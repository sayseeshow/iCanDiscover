<?php

declare(strict_types=1);

namespace App\Controller;

use App\Config\Env;
use App\Gemini\GeminiClient;
use App\Gemini\PromptBuilder;
use App\Gemini\SchemaDefinitions;
use App\Http\RateLimiter;
use App\Http\Request;
use App\Http\Response;
use App\Security\InputValidator;
use App\Support\MetricsRecorder;

final class ProbeController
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
        $moduleTitle = InputValidator::validateBoundedText($body['moduleTitle'] ?? '', 200, 'moduleTitle');
        $moduleSummary = InputValidator::validateBoundedText(
            $body['moduleSummary'] ?? '',
            InputValidator::MAX_MODULE_SUMMARY_CHARS,
            'moduleSummary'
        );
        $probeType = trim((string) ($body['probeType'] ?? ''));
        if (!in_array($probeType, ['analogy', 'edge_case', 'recall_challenge'], true)) {
            Response::error('INVALID_INPUT', 'probeType must be analogy, edge_case, or recall_challenge.', 400);
        }

        $focusedNode = null;
        if (isset($body['focusedNode']) && is_string($body['focusedNode']) && trim($body['focusedNode']) !== '') {
            $focusedNode = InputValidator::validateBoundedText(
                $body['focusedNode'],
                InputValidator::MAX_FOCUSED_NODE_CHARS,
                'focusedNode'
            );
        }

        $language = InputValidator::validateLanguage(isset($body['language']) ? (string) $body['language'] : null, 'en');
        $groundingEnabled = filter_var($body['groundingEnabled'] ?? false, FILTER_VALIDATE_BOOLEAN);
        $codeVerificationEnabled = filter_var($body['codeVerificationEnabled'] ?? false, FILTER_VALIDATE_BOOLEAN);

        RateLimiter::checkGeminiGeneration($tenant['tenantKey'], $request->clientIp());

        // Re-apply safety check on free-text probe inputs
        $triageText = $topic . ($focusedNode !== null ? ' — ' . $focusedNode : '');
        $triage = GeminiClient::runSafetyTriage(PromptBuilder::buildTriagePrompt($triageText, $language), 200);
        if (($triage['data']['isSafe'] ?? true) === false) {
            Response::error('SAFETY_BLOCK', 'This probe cannot be generated under safety policies.', 422);
        }

        $tools = [];
        if ($groundingEnabled && Env::bool('ENABLE_GROUNDING', true)) {
            $tools[] = ['google_search' => new \stdClass()];
        }
        if ($probeType === 'recall_challenge' && $codeVerificationEnabled && Env::bool('ENABLE_CODE_EXECUTION', true)) {
            $tools[] = ['code_execution' => new \stdClass()];
        }

        $res = GeminiClient::generateStructured(
            GeminiClient::fastModel(),
            PromptBuilder::probeSystemInstruction(),
            [['text' => PromptBuilder::buildProbePrompt($topic, $moduleTitle, $moduleSummary, $probeType, $focusedNode, $language)]],
            SchemaDefinitions::probe(),
            450,
            'LOW',
            $tools
        );

        $latencyMs = (int) round((microtime(true) - $startedAt) * 1000);
        MetricsRecorder::record('probe', $res['modelUsed'], false, $latencyMs, $res['usage'], $res['toolsUsed']);

        $data = $res['data'];
        Response::json([
            'modelUsed' => $res['modelUsed'],
            'toolsUsed' => $res['toolsUsed'],
            'title' => (string) ($data['title'] ?? ''),
            'cardBody' => (string) ($data['cardBody'] ?? ''),
            'revealAnswer' => isset($data['revealAnswer']) && is_string($data['revealAnswer']) ? $data['revealAnswer'] : null,
            'usage' => $res['usage'],
        ]);
    }
}
