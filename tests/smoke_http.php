#!/usr/bin/env php
<?php

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    fwrite(STDERR, "CLI only.\n");
    exit(1);
}

$root = dirname(__DIR__);
require_once $root . '/src/Support/TopicCanonicalizer.php';
use App\Support\TopicCanonicalizer;

$tmpDb = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'icd_smoke_' . getmypid() . '.sqlite';

putenv('APP_ENV=local');
putenv('DB_DRIVER=sqlite');
putenv('DB_SQLITE_PATH=' . $tmpDb);
putenv('SESSION_SECRET=smoke_test_secret_at_least_32_bytes_long_999');

exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($root . '/bin/migrate.php'), $migOut, $migCode);
if ($migCode !== 0) {
    fwrite(STDERR, "Migration failed\n");
    exit(1);
}

$smokeShareToken = '0123456789abcdef0123456789abcdef';
$smokeGraphJson = json_encode([
    'title' => 'Smoke Quantum Guide',
    'estimatedTotalMinutes' => 25,
    'modules' => [
        ['id' => 'mod_1', 'title' => 'Wave Basics', 'objective' => 'Understand waves', 'estimatedMinutes' => 10, 'dependsOn' => []],
        ['id' => 'mod_2', 'title' => 'Superposition', 'objective' => 'Explore quantum states', 'estimatedMinutes' => 15, 'dependsOn' => ['mod_1']],
    ],
]);
$smokePdo = new PDO('sqlite:' . $tmpDb);
$smokePdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
$smokePdo->prepare(
    'INSERT INTO roadmaps
     (id, user_id, guest_session_id, share_token, is_public_share, topic, topic_normalized, language, level, depth_mode, title, graph_json, progress_pct)
     VALUES (?, NULL, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, 50)'
)->execute([
    '22222222-2222-4222-8222-222222222222',
    '33333333-3333-4333-8333-333333333333',
    $smokeShareToken,
    'Quantum Physics',
    'quantum-physics',
    'fr',
    'beginner',
    'standard',
    'Guide Quantique',
    $smokeGraphJson,
]);

$bypassTopic = 'Cache Bypass Test';
$scopeBypassKey = TopicCanonicalizer::buildCacheKey('scope', $bypassTopic, '', 'standard', 'beginner', [], 'en', false, false, null);
$roadmapBypassKey = TopicCanonicalizer::buildCacheKey('roadmap', $bypassTopic, '', 'standard', 'beginner', [], 'en', true, false, null);
$moduleBypassKey = TopicCanonicalizer::buildCacheKey('module', $bypassTopic, 'mod_1_Intro', 'standard', 'beginner', [], 'en', true, false, null);
$insCache = $smokePdo->prepare(
    'INSERT INTO module_contents (cache_key, endpoint, topic_normalized, module_title, language, is_demo_seed, content_json, sources_json, hit_count, expires_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, NULL, 0, NULL)'
);
$insCache->execute([$scopeBypassKey, 'scope', TopicCanonicalizer::normalize($bypassTopic), null, 'en', json_encode(['detectedLanguage' => 'en', 'isRtl' => false, 'isSafe' => true, 'needsGrounding' => false, 'needsCodeVerification' => false, 'questions' => []])]);
$insCache->execute([$roadmapBypassKey, 'roadmap', TopicCanonicalizer::normalize($bypassTopic), null, 'en', $smokeGraphJson]);
$insCache->execute([$moduleBypassKey, 'module', TopicCanonicalizer::normalize($bypassTopic), 'Intro', 'en', json_encode(['summary' => 'Cached summary', 'explanationSteps' => [], 'analogy' => 'Cached analogy', 'keyTakeaways' => [], 'diagram' => ['type' => 'concept_map', 'title' => 'Cached', 'fallbackNodes' => []], 'quiz' => []])]);
unset($smokePdo);

$port = random_int(20000, 39000);
$nullSink = DIRECTORY_SEPARATOR === '\\' ? 'NUL' : '/dev/null';
$tmpErr = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'icd_smoke_err_' . getmypid() . '.log';
$tmpPhpLog = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'icd_smoke_phperr_' . getmypid() . '.log';
$desc = [
    0 => ['file', $nullSink, 'r'],
    1 => ['file', $nullSink, 'w'],
    2 => ['file', $tmpErr, 'w'],
];
$proc = proc_open(
    [PHP_BINARY, '-d', 'error_log=' . $tmpPhpLog, '-S', '127.0.0.1:' . $port, '-t', $root . '/public', $root . '/public/api/index.php'],
    $desc,
    $pipes,
    null,
    null,
    ['bypass_shell' => true]
);
if (!is_resource($proc)) {
    fwrite(STDERR, "Failed to start php -S\n");
    exit(1);
}

usleep(500000);

$req = static function (string $path, string $method = 'GET', array $headers = [], ?string $body = null) use ($port): array {
    $ch = curl_init('http://127.0.0.1:' . $port . $path);
    curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
    curl_setopt($ch, CURLOPT_CUSTOMREQUEST, $method);
    curl_setopt($ch, CURLOPT_TIMEOUT, 5);
    if ($headers !== []) {
        curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);
    }
    if ($body !== null) {
        curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
    }
    $out = (string) curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    unset($ch);
    return [$code, $out];
};

$results = [
    'home' => $req('/'),
    'home_fr' => $req('/?lang=fr'),
    'share_spa' => $req('/share/abcdef1234567890'),
    'share_dynamic' => $req('/share/' . $smokeShareToken . '?m=mod_2'),
    'asset_app_js' => $req('/assets/v20270108b/js/app.js')[0],
    'asset_i18n_js' => $req('/assets/js/i18n.js')[0],
    'asset_main_css' => $req('/assets/v20270108b/css/main.css')[0],
    'og_image' => $req('/assets/v20270108b/og-image.png')[0],
    'apple_touch_icon' => $req('/assets/v20270108b/apple-touch-icon.png')[0],
    'favicon_svg' => $req('/assets/favicon.svg')[0],
    'favicon_ico' => $req('/favicon.ico')[0],
    'health' => $req('/api/health'),
    'config' => $req('/api/config'),
    'history' => $req('/api/history', 'GET', ['X-Guest-Session-Id: 11111111-1111-4111-8111-111111111111']),
    'csrf_bad_origin' => $req('/api/scope', 'POST', ['Origin: https://evil.example', 'Content-Type: application/json'], '{}'),
    'empty_scope' => $req('/api/scope', 'POST', ['Content-Type: application/json', 'X-Requested-With: fetch'], '{}'),
    'bad_probe_type' => $req('/api/concept/probe', 'POST', ['Content-Type: application/json', 'X-Requested-With: fetch'], json_encode([
        'topic' => 'Python',
        'moduleTitle' => 'Lists',
        'moduleSummary' => 'Ordered collections',
        'probeType' => 'chat_message',
    ])),
    'voice_disabled' => $req('/api/voice/token', 'POST', ['Content-Type: application/json', 'X-Requested-With: fetch'], '{}'),
    'missing_roadmap' => $req('/api/roadmaps/11111111-1111-4111-8111-111111111111', 'GET', ['X-Guest-Session-Id: 11111111-1111-4111-8111-111111111111']),
    'scope_cache_hit' => $req('/api/scope', 'POST', ['Content-Type: application/json', 'X-Requested-With: fetch', 'X-Guest-Session-Id: 44444444-4444-4444-8444-444444444444'], json_encode([
        'topic' => $bypassTopic,
        'uiLanguage' => 'en',
        'forceLive' => false,
    ])),
    'scope_force_live' => $req('/api/scope', 'POST', ['Content-Type: application/json', 'X-Requested-With: fetch', 'X-Guest-Session-Id: 44444444-4444-4444-8444-444444444444'], json_encode([
        'topic' => $bypassTopic,
        'uiLanguage' => 'en',
        'forceLive' => true,
    ])),
    'roadmap_cache_hit' => $req('/api/roadmap', 'POST', ['Content-Type: application/json', 'X-Requested-With: fetch', 'X-Guest-Session-Id: 44444444-4444-4444-8444-444444444444'], json_encode([
        'topic' => $bypassTopic,
        'language' => 'en',
        'level' => 'beginner',
        'depthMode' => 'standard',
        'groundingEnabled' => true,
        'forceLive' => false,
    ])),
    'roadmap_force_live' => $req('/api/roadmap', 'POST', ['Content-Type: application/json', 'X-Requested-With: fetch', 'X-Guest-Session-Id: 44444444-4444-4444-8444-444444444444'], json_encode([
        'topic' => $bypassTopic,
        'language' => 'en',
        'level' => 'beginner',
        'depthMode' => 'standard',
        'groundingEnabled' => true,
        'forceLive' => true,
    ])),
    'module_cache_hit' => $req('/api/module', 'POST', ['Content-Type: application/json', 'X-Requested-With: fetch', 'X-Guest-Session-Id: 55555555-5555-4555-8555-555555555555'], json_encode([
        'topic' => $bypassTopic,
        'moduleId' => 'mod_1',
        'moduleTitle' => 'Intro',
        'objective' => 'Basics',
        'level' => 'beginner',
        'language' => 'en',
        'groundingEnabled' => true,
        'codeVerificationEnabled' => false,
        'forceLive' => false,
    ])),
    'module_force_live' => $req('/api/module', 'POST', ['Content-Type: application/json', 'X-Requested-With: fetch', 'X-Guest-Session-Id: 55555555-5555-4555-8555-555555555555'], json_encode([
        'topic' => $bypassTopic,
        'moduleId' => 'mod_1',
        'moduleTitle' => 'Intro',
        'objective' => 'Basics',
        'level' => 'beginner',
        'language' => 'en',
        'groundingEnabled' => true,
        'codeVerificationEnabled' => false,
        'forceLive' => true,
    ])),
];

proc_terminate($proc);
proc_close($proc);
@unlink($tmpDb);
@unlink($tmpDb . '-wal');
@unlink($tmpDb . '-shm');
foreach ([$scopeBypassKey, $roadmapBypassKey, $moduleBypassKey] as $l2Key) {
    @unlink(sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'icd_l2_' . $l2Key . '.json');
}

$healthJson = json_decode($results['health'][1], true);
$configJson = json_decode($results['config'][1], true);
$historyJson = json_decode($results['history'][1], true);
$csrfJson = json_decode($results['csrf_bad_origin'][1], true);
$scopeJson = json_decode($results['empty_scope'][1], true);
$scopeHitJson = json_decode($results['scope_cache_hit'][1], true);
$scopeLiveJson = json_decode($results['scope_force_live'][1], true);
$roadmapHitJson = json_decode($results['roadmap_cache_hit'][1], true);
$roadmapLiveJson = json_decode($results['roadmap_force_live'][1], true);
$moduleHitJson = json_decode($results['module_cache_hit'][1], true);
$moduleLiveJson = json_decode($results['module_force_live'][1], true);

$homeHtml = $results['home'][1];
$homeFrHtml = $results['home_fr'][1];
$shareFallbackHtml = $results['share_spa'][1];
$shareDynamicHtml = $results['share_dynamic'][1];

$checks = [
    'home_200' => $results['home'][0] === 200,
    'home_og_title' => str_contains($homeHtml, 'property="og:title"'),
    'home_twitter_card' => str_contains($homeHtml, 'name="twitter:card" content="summary_large_image"'),
    'home_og_image' => str_contains($homeHtml, 'og-image.png'),
    'home_fr_200' => $results['home_fr'][0] === 200,
    'home_fr_lang' => str_contains($homeFrHtml, '<html lang="fr"'),
    'home_fr_locale' => str_contains($homeFrHtml, 'property="og:locale" content="fr_FR"'),
    'share_spa_200' => $results['share_spa'][0] === 200,
    'share_spa_title' => str_contains($shareFallbackHtml, '<title>Shared Skill Graph — iCanDiscover</title>'),
    'share_dyn_200' => $results['share_dynamic'][0] === 200,
    'share_dyn_title' => str_contains($shareDynamicHtml, 'Superposition — Guide Quantique | iCanDiscover'),
    'share_dyn_type' => str_contains($shareDynamicHtml, 'property="og:type" content="article"'),
    'share_dyn_module_url' => str_contains($shareDynamicHtml, '?m=mod_2'),
    'asset_app_js' => $results['asset_app_js'] === 200,
    'asset_i18n_js' => $results['asset_i18n_js'] === 200,
    'asset_main_css' => $results['asset_main_css'] === 200,
    'og_image' => $results['og_image'] === 200,
    'apple_touch_icon' => $results['apple_touch_icon'] === 200,
    'favicon_svg' => $results['favicon_svg'] === 200,
    'favicon_ico' => $results['favicon_ico'] === 200,
    'health' => $results['health'][0] === 200 && ($healthJson['status'] ?? '') === 'ok' && ($healthJson['dbDriver'] ?? '') === 'sqlite',
    'config' => $results['config'][0] === 200 && count($configJson['demoTopics'] ?? []) === 3,
    'history' => $results['history'][0] === 200 && ($historyJson['roadmaps'] ?? null) === [],
    'csrf_bad_origin' => $results['csrf_bad_origin'][0] === 403 && ($csrfJson['error']['code'] ?? '') === 'UNAUTHORIZED',
    'empty_scope' => $results['empty_scope'][0] === 400 && ($scopeJson['error']['code'] ?? '') === 'INVALID_INPUT',
    'bad_probe_type' => $results['bad_probe_type'][0] === 400,
    'voice_disabled' => $results['voice_disabled'][0] === 404,
    'missing_roadmap' => $results['missing_roadmap'][0] === 404,
    'scope_cache_hit' => $results['scope_cache_hit'][0] === 200 && ($scopeHitJson['cacheHit'] ?? false) === true,
    'scope_force_live_bypasses_cache' => $results['scope_force_live'][0] === 500 && ($scopeLiveJson['error']['code'] ?? '') === 'INTERNAL_ERROR' && ($scopeLiveJson['cacheHit'] ?? null) === null,
    'roadmap_cache_hit' => $results['roadmap_cache_hit'][0] === 200 && ($roadmapHitJson['cacheHit'] ?? false) === true,
    'roadmap_force_live_bypasses_cache' => $results['roadmap_force_live'][0] === 500 && ($roadmapLiveJson['error']['code'] ?? '') === 'INTERNAL_ERROR' && ($roadmapLiveJson['cacheHit'] ?? null) === null,
    'module_cache_hit' => $results['module_cache_hit'][0] === 200 && ($moduleHitJson['cacheHit'] ?? false) === true && ($moduleHitJson['modelUsed'] ?? '') === 'cache',
    'module_force_live_bypasses_cache' => $results['module_force_live'][0] === 500 && ($moduleLiveJson['error']['code'] ?? '') === 'INTERNAL_ERROR' && ($moduleLiveJson['cacheHit'] ?? null) === null,
];
$failedChecks = array_keys(array_filter($checks, static fn(bool $v): bool => !$v));
$ok = $failedChecks === [];

$serverErr = (is_file($tmpErr) ? (string) file_get_contents($tmpErr) : '') . "\n" . (is_file($tmpPhpLog) ? (string) file_get_contents($tmpPhpLog) : '');
@unlink($tmpErr);
@unlink($tmpPhpLog);

fwrite(STDOUT, json_encode([
    'ok' => $ok,
    'failedChecks' => $failedChecks,
    'homeStatus' => $results['home'][0],
    'homeFrStatus' => $results['home_fr'][0],
    'shareSpaStatus' => $results['share_spa'][0],
    'shareDynamicStatus' => $results['share_dynamic'][0],
    'ogImageStatus' => $results['og_image'],
    'appleTouchIconStatus' => $results['apple_touch_icon'],
    'health' => $healthJson,
    'configStatus' => $results['config'][0],
    'configRaw' => $configJson ?? $results['config'][1],
    'historyStatus' => $results['history'][0],
    'csrfStatus' => $results['csrf_bad_origin'][0],
    'emptyScopeStatus' => $results['empty_scope'][0],
    'emptyScopeRaw' => $scopeJson ?? $results['empty_scope'][1],
    'serverErr' => $ok ? '' : $serverErr,
], JSON_PRETTY_PRINT) . PHP_EOL);

exit($ok ? 0 : 1);
