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

final class ScopeController
{
    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function handle(Request $request, array $tenant, array $params): never
    {
        $startedAt = microtime(true);
        $contentType = strtolower((string) $request->header('content-type', ''));
        $isMultipart = str_starts_with($contentType, 'multipart/form-data');
        $body = $isMultipart ? $request->post : $request->json();

        $rawTopic = (string) ($body['topic'] ?? '');
        $uiLanguage = InputValidator::validateLanguage(isset($body['uiLanguage']) ? (string) $body['uiLanguage'] : null, 'en');
        $forceLive = filter_var($body['forceLive'] ?? false, FILTER_VALIDATE_BOOLEAN);

        $youtubeUrl = null;
        if (!empty($body['youtubeUrl'])) {
            if (!Env::bool('ENABLE_YOUTUBE_INPUT', true)) {
                Response::error('INVALID_INPUT', 'YouTube input is currently disabled.', 400);
            }
            $youtubeUrl = InputValidator::validateYoutubeUrl((string) $body['youtubeUrl']);
        }

        $sourceUrl = null;
        if (!empty($body['sourceUrl'])) {
            if (!Env::bool('ENABLE_URL_CONTEXT', true)) {
                Response::error('INVALID_INPUT', 'URL context compilation is currently disabled.', 400);
            }
            $sourceUrl = InputValidator::validatePublicHttpsUrl((string) $body['sourceUrl']);
        }

        $uploadedFile = null;
        if ($isMultipart && isset($request->files['file']) && is_array($request->files['file'])
            && ($request->files['file']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_NO_FILE) {
            if (!Env::bool('ENABLE_MULTIMODAL', true)) {
                Response::error('INVALID_INPUT', 'Multimodal upload is currently disabled.', 400);
            }
            $uploadedFile = InputValidator::validateUploadedFile($request->files['file']);
        }

        if (trim($rawTopic) === '' && ($uploadedFile !== null || $youtubeUrl !== null || $sourceUrl !== null)) {
            $rawTopic = $youtubeUrl !== null
                ? 'Video study curriculum'
                : ($sourceUrl !== null ? 'Web article curriculum' : 'Uploaded study material curriculum');
        }

        $topic = InputValidator::validateTopic($rawTopic);
        $hasExternalMedia = $uploadedFile !== null || $youtubeUrl !== null || $sourceUrl !== null;

        if ($forceLive) {
            RateLimiter::checkForceLive($tenant['tenantKey'], $request->clientIp());
        }

        // Canonical cache lookup for text-only requests
        $cacheKey = null;
        if (!$hasExternalMedia) {
            $cacheKey = TopicCanonicalizer::buildCacheKey(
                'scope',
                $topic,
                '',
                'standard',
                'beginner',
                [],
                $uiLanguage,
                false,
                false,
                null
            );

            if (!$forceLive) {
                $cached = MetricsRecorder::getCachedContent($cacheKey);
                if ($cached !== null) {
                    $latencyMs = (int) round((microtime(true) - $startedAt) * 1000);
                    MetricsRecorder::record('scope', 'cache', true, $latencyMs);
                    $payload = self::enrichMaterialSignature($cached['content']);
                    $payload['cacheHit'] = true;
                    $payload['latencyMs'] = $latencyMs;
                    Response::json($payload);
                }
            }
        }

        // Live Gemini API call path: enforce generation quota
        RateLimiter::checkGeminiGeneration($tenant['tenantKey'], $request->clientIp());

        $result = Connection::withSingleFlightLock($cacheKey ?? ('scope_' . bin2hex(random_bytes(8))), static function () use (
            $topic,
            $uiLanguage,
            $youtubeUrl,
            $sourceUrl,
            $uploadedFile,
            $hasExternalMedia,
            $cacheKey,
            $forceLive
        ): array {
            if (!$forceLive && $cacheKey !== null) {
                $again = MetricsRecorder::getCachedContent($cacheKey);
                if ($again !== null) {
                    return [
                        'data' => $again['content'],
                        'modelUsed' => 'cache',
                        'usage' => [],
                        'toolsUsed' => [],
                        'cacheHit' => true,
                    ];
                }
            }

            // Step 1: Decision pre-triage for text-only prompts
            if (!$hasExternalMedia) {
                $triage = GeminiClient::runSafetyTriage(PromptBuilder::buildTriagePrompt($topic, $uiLanguage), 250);

                $triageData = $triage['data'];
                if (($triageData['isSafe'] ?? true) === false) {
                    return [
                        'data' => [
                            'detectedLanguage' => (string) ($triageData['detectedLanguage'] ?? $uiLanguage),
                            'isRtl' => (bool) ($triageData['isRtl'] ?? false),
                            'isSafe' => false,
                            'refusalCategory' => $triageData['refusalCategory'] ?? 'unsafe',
                            'refusalReason' => (string) ($triageData['refusalReason'] ?? 'This topic falls outside educational scope. Please consult a qualified professional.'),
                            'needsGrounding' => false,
                            'needsCodeVerification' => false,
                            'questions' => [],
                        ],
                        'modelUsed' => $triage['modelUsed'],
                        'usage' => $triage['usage'],
                        'toolsUsed' => [],
                        'cacheHit' => false,
                    ];
                }
            }

            // Step 2: Scope generation (with multimodal / YouTube / url_context if provided)
            $promptText = PromptBuilder::buildScopePrompt(
                $topic,
                $uiLanguage,
                $sourceUrl,
                $youtubeUrl,
                $uploadedFile !== null
            );

            if ($uploadedFile !== null && $uploadedFile['requiresFileSearch']) {
                $res = GeminiClient::analyzeLargePdfWithFilesApi(
                    $uploadedFile['bytes'],
                    GeminiClient::primaryModel(),
                    PromptBuilder::scopeSystemInstruction(),
                    $promptText,
                    SchemaDefinitions::scope()
                );
            } else {
                $parts = [];
                $tools = [];
                $model = GeminiClient::fastModel();

                if ($uploadedFile !== null) {
                    $parts[] = [
                        'inline_data' => [
                            'mime_type' => $uploadedFile['mimeType'],
                            'data' => base64_encode($uploadedFile['bytes']),
                        ],
                    ];
                    $model = GeminiClient::primaryModel();
                }

                if ($youtubeUrl !== null) {
                    $parts[] = [
                        'file_data' => [
                            'mime_type' => 'video/*',
                            'file_uri' => $youtubeUrl,
                        ],
                    ];
                    $model = GeminiClient::primaryModel();
                }

                if ($sourceUrl !== null) {
                    $tools[] = ['url_context' => new \stdClass()];
                    $model = GeminiClient::primaryModel();
                }

                $parts[] = ['text' => $promptText];
                $thinkingLevel = $model === GeminiClient::fastModel() ? 'LOW' : 'MEDIUM';

                $res = GeminiClient::generateStructured(
                    $model,
                    PromptBuilder::scopeSystemInstruction(),
                    $parts,
                    SchemaDefinitions::scope(),
                    600,
                    $thinkingLevel,
                    $tools
                );
            }

            $data = $res['data'];
            if (!$hasExternalMedia && $cacheKey !== null && ($data['isSafe'] ?? true) === true) {
                MetricsRecorder::putCachedContent(
                    $cacheKey,
                    'scope',
                    TopicCanonicalizer::normalize($topic),
                    null,
                    $uiLanguage,
                    $data,
                    [],
                    false
                );
            }

            return [
                'data' => $data,
                'modelUsed' => $res['modelUsed'],
                'usage' => $res['usage'],
                'toolsUsed' => $res['toolsUsed'],
                'cacheHit' => false,
            ];
        });

        $latencyMs = (int) round((microtime(true) - $startedAt) * 1000);
        MetricsRecorder::record(
            'scope',
            $result['modelUsed'],
            $result['cacheHit'],
            $latencyMs,
            $result['usage'],
            $result['toolsUsed']
        );

        $payload = self::enrichMaterialSignature($result['data']);
        $payload['cacheHit'] = $result['cacheHit'];
        $payload['modelUsed'] = $result['modelUsed'];
        $payload['toolsUsed'] = $result['toolsUsed'];
        $payload['latencyMs'] = $latencyMs;
        if (!empty($result['usage'])) {
            $payload['usage'] = $result['usage'];
        }

        Response::json($payload);
    }

    /**
     * @param array<string, mixed> $data
     * @return array<string, mixed>
     */
    private static function enrichMaterialSignature(array $data): array
    {
        if (!empty($data['materialContext']) && is_string($data['materialContext'])) {
            $data['materialContextSig'] = PromptGuard::signMaterialContext($data['materialContext']);
        }
        return $data;
    }
}
