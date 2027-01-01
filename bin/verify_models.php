#!/usr/bin/env php
<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/src/bootstrap.php';

use App\Config\Env;
use App\Gemini\GeminiClient;

if (PHP_SAPI !== 'cli') {
    fwrite(STDERR, "CLI only.\n");
    exit(1);
}

if (!GeminiClient::isConfigured()) {
    fwrite(STDERR, "[FAIL] GEMINI_API_KEY is not set in the server environment.\n");
    exit(1);
}

$deprecated = ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-4-argon'];
$configured = [
    'GEMINI_MODEL_PRIMARY' => GeminiClient::primaryModel(),
    'GEMINI_MODEL_FAST' => GeminiClient::fastModel(),
    'GEMINI_MODEL_DECISION' => GeminiClient::decisionModel(),
];

if (Env::voiceMode() === 'standard') {
    $configured['GEMINI_MODEL_VOICE_TRANSCRIBE'] = (string) Env::get('GEMINI_MODEL_VOICE_TRANSCRIBE', 'gemini-transcribe-1');
    $configured['GEMINI_MODEL_VOICE_TTS'] = (string) Env::get('GEMINI_MODEL_VOICE_TTS', 'gemini-3.8-flash-tts');
} elseif (Env::voiceMode() === 'live') {
    $configured['GEMINI_MODEL_VOICE_LIVE'] = (string) Env::get('GEMINI_MODEL_VOICE_LIVE', 'gemini-live-1');
}

foreach ($configured as $var => $slug) {
    if (in_array(strtolower($slug), $deprecated, true)) {
        fwrite(STDERR, "[FAIL] {$var}={$slug} is deprecated.\n");
        exit(1);
    }
}

$models = GeminiClient::listModels();
$available = [];
foreach ($models as $m) {
    if (!is_array($m) || empty($m['name'])) {
        continue;
    }
    $short = preg_replace('#^models/#', '', (string) $m['name']);
    $available[$short] = $m;
}

$allOk = true;
foreach ($configured as $var => $slug) {
    if (isset($available[$slug])) {
        fwrite(STDOUT, "[OK] {$var}={$slug} is active in /v1beta/models.\n");
    } else {
        fwrite(STDERR, "[WARN/FAIL] {$var}={$slug} was not found in /v1beta/models.\n");
        $allOk = false;
    }
}

exit($allOk ? 0 : 1);
