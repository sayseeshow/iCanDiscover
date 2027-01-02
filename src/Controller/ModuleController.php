<?php

declare(strict_types=1);

namespace App\Controller;

use App\Config\Env;
use App\Database\Connection;
use App\Gemini\GeminiClient;
use App\Gemini\PromptBuilder;
use App\Gemini\SchemaDefinitions;
use App\Http\RateLimiter;
use App\Http\Request;
use App\Http\Response;
use App\Security\InputValidator;
use App\Security\PromptGuard;
use App\Support\MetricsRecorder;
use App\Support\TopicCanonicalizer;
use App\Validation\SchemaValidator;

final class ModuleController
{
    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function handle(Request $request, array $tenant, array $params): never
    {
        $startedAt = microtime(true);
        $body = $request->json();

        $topic = InputValidator::validateTopic((string) ($body['topic'] ?? ''));
        $moduleId = InputValidator::validateBoundedText($body['moduleId'] ?? 'mod_1', 64, 'moduleId');
        $moduleTitle = InputValidator::validateBoundedText($body['moduleTitle'] ?? '', 200, 'moduleTitle');
        $objective = InputValidator::validateBoundedText($body['objective'] ?? $moduleTitle, 400, 'objective');
        $level = InputValidator::validateLevel(isset($body['level']) ? (string) $body['level'] : null);
        $language = InputValidator::validateLanguage(isset($body['language']) ? (string) $body['language'] : null, 'en');
        $groundingEnabled = filter_var($body['groundingEnabled'] ?? true, FILTER_VALIDATE_BOOLEAN);
        $codeVerificationEnabled = filter_var($body['codeVerificationEnabled'] ?? false, FILTER_VALIDATE_BOOLEAN);
        $forceLive = filter_var($body['forceLive'] ?? false, FILTER_VALIDATE_BOOLEAN);

        $youtubeUrl = null;
        if (!empty($body['youtubeUrl'])) {
            $youtubeUrl = InputValidator::validateYoutubeUrl((string) $body['youtubeUrl']);
        }

        $materialContext = null;
        if (isset($body['materialContext']) && is_string($body['materialContext']) && trim($body['materialContext']) !== '') {
            $materialContext = trim($body['materialContext']);
            $sig = is_string($body['materialContextSig'] ?? null) ? trim($body['materialContextSig']) : '';
            if (!PromptGuard::verifyMaterialContext($materialContext, $sig)) {
                Response::error('UNAUTHORIZED', 'Invalid or tampered material context signature.', 403);
            }
        }

        if ($forceLive) {
            RateLimiter::checkForceLive($tenant['tenantKey'], $request->clientIp());
        }

        $cacheKey = $materialContext === null
            ? TopicCanonicalizer::buildCacheKey(
                'module',
                $topic,
                $moduleId . '_' . $moduleTitle,
                'standard',
                $level,
                [],
                $language,
                $groundingEnabled,
                $codeVerificationEnabled,
                $youtubeUrl
            )
            : null;

        // Note: `bin/seed_demos.php` seeds Module 1 keyed by `mod_1`
        $altDemoKey = null;
        if ($materialContext === null && $moduleId === 'mod_1') {
            $altDemoKey = TopicCanonicalizer::buildCacheKey(
                'module',
                $topic,
                'mod_1',
                'standard',
                $level,
                [],
                $language,
                $groundingEnabled,
                $codeVerificationEnabled,
                null
            );
        }

        if (!$forceLive && $cacheKey !== null) {
            $cached = MetricsRecorder::getCachedContent($cacheKey)
                ?? ($altDemoKey !== null ? MetricsRecorder::getCachedContent($altDemoKey) : null);
            if ($cached !== null) {
                $latencyMs = (int) round((microtime(true) - $startedAt) * 1000);
                MetricsRecorder::record('module', 'cache', true, $latencyMs);
                Response::json(self::formatResponse(
                    $cached['content'],
                    $cached['sources'],
                    true,
                    'cache',
                    [],
                    $latencyMs,
                    $youtubeUrl,
                    []
                ));
            }
        }

        RateLimiter::checkGeminiGeneration($tenant['tenantKey'], $request->clientIp());

        $result = Connection::withSingleFlightLock($cacheKey ?? ('mod_' . bin2hex(random_bytes(8))), static function () use (
            $topic,
            $moduleId,
            $moduleTitle,
            $objective,
            $level,
            $language,
            $groundingEnabled,
            $codeVerificationEnabled,
            $materialContext,
            $youtubeUrl,
            $cacheKey,
            $altDemoKey,
            $forceLive
        ): array {
            if (!$forceLive && $cacheKey !== null) {
                $again = MetricsRecorder::getCachedContent($cacheKey)
                    ?? ($altDemoKey !== null ? MetricsRecorder::getCachedContent($altDemoKey) : null);
                if ($again !== null) {
                    return [
                        'data' => $again['content'],
                        'sources' => $again['sources'],
                        'modelUsed' => 'cache',
                        'toolsUsed' => [],
                        'usage' => [],
                        'cacheHit' => true,
                    ];
                }
            }

            $tools = [];
            if ($groundingEnabled && Env::bool('ENABLE_GROUNDING', true)) {
                $tools[] = ['google_search' => new \stdClass()];
            }
            if ($codeVerificationEnabled && Env::bool('ENABLE_CODE_EXECUTION', true)) {
                $tools[] = ['code_execution' => new \stdClass()];
            }

            $parts = [];
            if ($youtubeUrl !== null) {
                $parts[] = ['file_data' => ['mime_type' => 'video/*', 'file_uri' => $youtubeUrl]];
            }
            $parts[] = ['text' => PromptBuilder::buildModulePrompt(
                $topic,
                $moduleTitle,
                $objective,
                $level,
                $language,
                $codeVerificationEnabled,
                $materialContext
            )];

            $res = GeminiClient::generateStructured(
                GeminiClient::primaryModel(),
                PromptBuilder::moduleSystemInstruction(),
                $parts,
                SchemaDefinitions::module(),
                5500,
                'LOW',
                $tools,
                static function (array $d): array {
                    $errs = SchemaValidator::validateDiagramSemantics($d['diagram'] ?? [], false);
                    return array_merge($errs, SchemaValidator::validateQuizSemantics($d['quiz'] ?? [], 3, 4));
                }
            );

            if ($cacheKey !== null) {
                MetricsRecorder::putCachedContent(
                    $cacheKey,
                    'module',
                    TopicCanonicalizer::normalize($topic),
                    $moduleTitle,
                    $language,
                    $res['data'],
                    $res['sources'],
                    false
                );
            }

            return [
                'data' => $res['data'],
                'sources' => $res['sources'],
                'modelUsed' => $res['modelUsed'],
                'toolsUsed' => $res['toolsUsed'],
                'usage' => $res['usage'],
                'cacheHit' => false,
            ];
        });

        $latencyMs = (int) round((microtime(true) - $startedAt) * 1000);
        MetricsRecorder::record(
            'module',
            $result['modelUsed'],
            $result['cacheHit'],
            $latencyMs,
            $result['usage'],
            $result['toolsUsed']
        );

        Response::json(self::formatResponse(
            $result['data'],
            $result['sources'],
            $result['cacheHit'],
            $result['modelUsed'],
            $result['toolsUsed'],
            $latencyMs,
            $youtubeUrl,
            $result['usage']
        ));
    }

    /**
     * @param array<string, mixed> $data
     * @param array<int, array{title: string, url: string}> $sources
     * @param string[] $toolsUsed
     * @param array<string, int|string> $usage
     * @return array<string, mixed>
     */
    public static function formatResponse(
        array $data,
        array $sources,
        bool $cacheHit,
        string $modelUsed,
        array $toolsUsed,
        int $latencyMs,
        ?string $youtubeUrl,
        array $usage
    ): array {
        $videoJumpSec = null;
        $videoJumpUrl = null;
        if ($youtubeUrl !== null && isset($data['videoJumpSec']) && is_int($data['videoJumpSec']) && $data['videoJumpSec'] >= 0) {
            $videoJumpSec = $data['videoJumpSec'];
            $videoJumpUrl = $youtubeUrl . '&t=' . $videoJumpSec . 's';
        }

        $resp = [
            'cacheHit' => $cacheHit,
            'modelUsed' => $modelUsed,
            'toolsUsed' => $toolsUsed,
            'latencyMs' => $latencyMs,
            'summary' => (string) ($data['summary'] ?? ''),
            'explanationSteps' => is_array($data['explanationSteps'] ?? null) ? $data['explanationSteps'] : [],
            'analogy' => (string) ($data['analogy'] ?? ''),
            'keyTakeaways' => is_array($data['keyTakeaways'] ?? null) ? $data['keyTakeaways'] : [],
            'videoJumpSec' => $videoJumpSec,
            'videoJumpUrl' => $videoJumpUrl,
            'diagram' => is_array($data['diagram'] ?? null) ? $data['diagram'] : ['type' => 'concept_map', 'title' => '', 'fallbackNodes' => []],
            'quiz' => is_array($data['quiz'] ?? null) ? $data['quiz'] : [],
            'sources' => $sources,
        ];
        if ($usage !== []) {
            $resp['usage'] = $usage;
        }
        return $resp;
    }
}
