#!/usr/bin/env php
<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/src/bootstrap.php';

use App\Config\Env;
use App\Database\Connection;
use App\Gemini\GeminiClient;
use App\Gemini\PromptBuilder;
use App\Gemini\SchemaDefinitions;
use App\Support\MetricsRecorder;
use App\Support\TopicCanonicalizer;
use App\Validation\SchemaValidator;

if (PHP_SAPI !== 'cli') {
    fwrite(STDERR, "CLI only.\n");
    exit(1);
}

if (!GeminiClient::isConfigured()) {
    fwrite(STDERR, "[FAIL] GEMINI_API_KEY must be set to seed live Gemini demo caches.\n");
    exit(1);
}

$pdo = Connection::get();
Connection::runMigrations($pdo, Connection::driver());

$languages = ['en', 'fr'];

foreach (TopicCanonicalizer::DEMO_TOPICS as $slug => $cfg) {
    foreach ($languages as $lang) {
        $topic = $lang === 'fr' ? $cfg['labelFr'] : $cfg['labelEn'];
        fwrite(STDOUT, "[SEED] {$slug} ({$lang}): {$topic}\n");

        // 1. /scope
        $scopeKey = TopicCanonicalizer::buildCacheKey(
            'scope',
            $topic,
            '',
            'standard',
            'beginner',
            [],
            $lang,
            false,
            false,
            null
        );
        $scopeRes = GeminiClient::generateStructured(
            GeminiClient::fastModel(),
            PromptBuilder::scopeSystemInstruction(),
            [['text' => PromptBuilder::buildScopePrompt($topic, $lang)]],
            SchemaDefinitions::scope(),
            600,
            'LOW'
        );
        MetricsRecorder::putCachedContent(
            $scopeKey,
            'scope',
            $slug,
            null,
            $lang,
            $scopeRes['data'],
            [],
            true
        );
        fwrite(STDOUT, "  - scope cached ({$scopeKey})\n");

        // 2. /roadmap
        $roadmapKey = TopicCanonicalizer::buildCacheKey(
            'roadmap',
            $topic,
            '',
            'standard',
            'beginner',
            [],
            $lang,
            $cfg['grounding'],
            false,
            null
        );
        $roadmapRes = GeminiClient::generateStructured(
            GeminiClient::primaryModel(),
            PromptBuilder::roadmapSystemInstruction(),
            [['text' => PromptBuilder::buildRoadmapPrompt($topic, [], $lang, 'standard', null)]],
            SchemaDefinitions::roadmap(),
            1200,
            strtoupper((string) Env::get('GEMINI_THINKING_LEVEL', 'HIGH')),
            [],
            static fn(array $d): array => SchemaValidator::validateRoadmapSemantics($d)
        );
        MetricsRecorder::putCachedContent(
            $roadmapKey,
            'roadmap',
            $slug,
            null,
            $lang,
            $roadmapRes['data'],
            [],
            true
        );
        fwrite(STDOUT, "  - roadmap cached ({$roadmapKey})\n");

        // 3. Module 1 ONLY (Modules 2+ remain 100% live)
        $firstMod = $roadmapRes['data']['modules'][0] ?? null;
        if (!is_array($firstMod)) {
            fwrite(STDERR, "  [WARN] Missing first module for {$slug} ({$lang})\n");
            continue;
        }
        $modId = (string) ($firstMod['id'] ?? 'mod_1');
        $modTitle = (string) ($firstMod['title'] ?? 'Module 1');
        $modObj = (string) ($firstMod['objective'] ?? $modTitle);

        $tools = [];
        if ($cfg['grounding'] && Env::bool('ENABLE_GROUNDING', true)) {
            $tools[] = ['google_search' => new \stdClass()];
        }
        if ($cfg['codeVerification'] && Env::bool('ENABLE_CODE_EXECUTION', true)) {
            $tools[] = ['code_execution' => new \stdClass()];
        }

        $modRes = GeminiClient::generateStructured(
            GeminiClient::primaryModel(),
            PromptBuilder::moduleSystemInstruction(),
            [['text' => PromptBuilder::buildModulePrompt($topic, $modTitle, $modObj, 'beginner', $lang, $cfg['codeVerification'])]],
            SchemaDefinitions::module(),
            2400,
            'MEDIUM',
            $tools,
            static function (array $d): array {
                $errs = SchemaValidator::validateDiagramSemantics($d['diagram'] ?? [], false);
                return array_merge($errs, SchemaValidator::validateQuizSemantics($d['quiz'] ?? [], 3, 4));
            }
        );

        // Cache under both exact mod_1+title key and canonical mod_1 fallback key
        $modKeyExact = TopicCanonicalizer::buildCacheKey(
            'module',
            $topic,
            $modId . '_' . $modTitle,
            'standard',
            'beginner',
            [],
            $lang,
            $cfg['grounding'],
            $cfg['codeVerification'],
            null
        );
        $modKeyCanonical = TopicCanonicalizer::buildCacheKey(
            'module',
            $topic,
            'mod_1',
            'standard',
            'beginner',
            [],
            $lang,
            $cfg['grounding'],
            $cfg['codeVerification'],
            null
        );

        MetricsRecorder::putCachedContent(
            $modKeyExact,
            'module',
            $slug,
            $modTitle,
            $lang,
            $modRes['data'],
            $modRes['sources'],
            true
        );
        MetricsRecorder::putCachedContent(
            $modKeyCanonical,
            'module',
            $slug,
            $modTitle,
            $lang,
            $modRes['data'],
            $modRes['sources'],
            true
        );
        fwrite(STDOUT, "  - Module 1 cached ({$modTitle})\n");
    }
}

fwrite(STDOUT, "[OK] Demo partial seed complete (Module 2+, Concept Lab & Remediation remain 100% live).\n");
