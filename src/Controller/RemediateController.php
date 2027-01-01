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
use App\Validation\SchemaValidator;

final class RemediateController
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
        $failedConcepts = InputValidator::validateFailedConcepts($body['failedConcepts'] ?? []);
        $previousAnalogy = InputValidator::validateBoundedText(
            $body['previousAnalogy'] ?? '',
            InputValidator::MAX_ANALOGY_CHARS,
            'previousAnalogy',
            false
        );
        $language = InputValidator::validateLanguage(isset($body['language']) ? (string) $body['language'] : null, 'en');
        $groundingEnabled = filter_var($body['groundingEnabled'] ?? false, FILTER_VALIDATE_BOOLEAN);

        RateLimiter::checkGeminiGeneration($tenant['tenantKey'], $request->clientIp());

        // Re-apply safety screening on free-text fields
        $triage = GeminiClient::runSafetyTriage(PromptBuilder::buildTriagePrompt($topic . ' — ' . $moduleTitle, $language), 200);
        if (($triage['data']['isSafe'] ?? true) === false) {
            Response::error('SAFETY_BLOCK', 'This remediation topic cannot be processed under safety policies.', 422);
        }

        $tools = [];
        if ($groundingEnabled && Env::bool('ENABLE_GROUNDING', true)) {
            $tools[] = ['google_search' => new \stdClass()];
        }

        $thinkingLevel = strtoupper((string) Env::get('GEMINI_THINKING_LEVEL', 'HIGH'));
        $res = GeminiClient::generateStructured(
            GeminiClient::primaryModel(),
            PromptBuilder::remediateSystemInstruction(),
            [['text' => PromptBuilder::buildRemediatePrompt($topic, $moduleTitle, $failedConcepts, $previousAnalogy, $language)]],
            SchemaDefinitions::remediate(),
            1000,
            $thinkingLevel,
            $tools,
            static function (array $d): array {
                $errs = SchemaValidator::validateDiagramSemantics($d['simplifiedDiagram'] ?? [], true);
                return array_merge($errs, SchemaValidator::validateQuizSemantics($d['miniCheck'] ?? [], 1, 2));
            }
        );

        $latencyMs = (int) round((microtime(true) - $startedAt) * 1000);
        MetricsRecorder::record('remediate', $res['modelUsed'], false, $latencyMs, $res['usage'], $res['toolsUsed']);

        $data = $res['data'];
        Response::json([
            'modelUsed' => $res['modelUsed'],
            'toolsUsed' => $res['toolsUsed'],
            'latencyMs' => $latencyMs,
            'remediationModuleId' => 'rem_' . time() . '_' . bin2hex(random_bytes(2)),
            'title' => (string) ($data['title'] ?? ''),
            'explanation' => (string) ($data['explanation'] ?? ''),
            'newAnalogy' => (string) ($data['newAnalogy'] ?? ''),
            'simplifiedDiagram' => $data['simplifiedDiagram'] ?? ['type' => 'concept_map', 'title' => '', 'fallbackNodes' => []],
            'miniCheck' => is_array($data['miniCheck'] ?? null) ? $data['miniCheck'] : [],
            'usage' => $res['usage'],
        ]);
    }
}
