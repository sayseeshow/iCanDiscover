<?php

declare(strict_types=1);

namespace App\Support;

use App\Config\Env;
use App\Database\Connection;

/**
 * Persists anonymized pipeline telemetry, manages L2 fast cache (APCu / temp file, 15m TTL)
 * and L3 DB cache (`module_contents`), and calculates live cacheHitRatio.
 */
final class MetricsRecorder
{
    private const L2_TTL_SECONDS = 900; // 15 minutes

    /**
     * @param string[] $toolsUsed
     * @param array<string, int> $usage
     */
    public static function record(
        string $endpoint,
        string $modelUsed,
        bool $cacheHit,
        int $latencyMs,
        array $usage = [],
        array $toolsUsed = []
    ): void {
        try {
            $pdo = Connection::get();
            $stmt = $pdo->prepare(
                'INSERT INTO pipeline_metrics
                 (endpoint, model_used, cache_hit, latency_ms, prompt_tokens, cached_tokens, output_tokens, thought_tokens, tools_used_json, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)'
            );
            $stmt->execute([
                $endpoint,
                $modelUsed,
                $cacheHit ? 1 : 0,
                max(0, $latencyMs),
                max(0, (int) ($usage['promptTokens'] ?? 0)),
                max(0, (int) ($usage['cachedTokens'] ?? 0)),
                max(0, (int) ($usage['outputTokens'] ?? 0)),
                max(0, (int) ($usage['thoughtTokens'] ?? 0)),
                json_encode(array_values($toolsUsed), JSON_UNESCAPED_SLASHES),
            ]);
        } catch (\Throwable $e) {
            LogRedactor::logError('MetricsRecorder::record', $e);
        }
    }

    public static function cacheHitRatio(): float
    {
        try {
            $pdo = Connection::get();
            $row = $pdo->query('SELECT COUNT(*) AS total, COALESCE(SUM(cache_hit), 0) AS hits FROM pipeline_metrics')->fetch();
            if (!is_array($row) || (int) $row['total'] === 0) {
                return 0.0;
            }
            return round(((int) $row['hits']) / ((int) $row['total']), 4);
        } catch (\Throwable) {
            return 0.0;
        }
    }

    /**
     * Reads cached pedagogical content from L2 (APCu/tmp) then L3 (DB `module_contents`).
     *
     * @return array{content: array<string, mixed>, sources: array<int, array{title: string, url: string}>, isDemoSeed: bool}|null
     */
    public static function getCachedContent(string $cacheKey): ?array
    {
        // L2: APCu or temp JSON cache
        $l2 = self::readL2($cacheKey);
        if ($l2 !== null) {
            return $l2;
        }

        // L3: Database `module_contents`
        $pdo = Connection::get();
        $stmt = $pdo->prepare(
            'SELECT content_json, sources_json, is_demo_seed
             FROM module_contents
             WHERE cache_key = ? AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)
             LIMIT 1'
        );
        $stmt->execute([$cacheKey]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            return null;
        }

        $content = json_decode((string) $row['content_json'], true);
        if (!is_array($content)) {
            return null;
        }
        $sources = [];
        if (isset($row['sources_json']) && is_string($row['sources_json']) && $row['sources_json'] !== '') {
            $dec = json_decode($row['sources_json'], true);
            if (is_array($dec)) {
                $sources = $dec;
            }
        }

        try {
            $upd = $pdo->prepare('UPDATE module_contents SET hit_count = hit_count + 1 WHERE cache_key = ?');
            $upd->execute([$cacheKey]);
        } catch (\Throwable) {
            // Non-critical counter update
        }

        $result = [
            'content' => $content,
            'sources' => $sources,
            'isDemoSeed' => ((int) ($row['is_demo_seed'] ?? 0)) === 1,
        ];
        self::writeL2($cacheKey, $result);
        return $result;
    }

    /**
     * @param array<string, mixed> $content
     * @param array<int, array{title: string, url: string}> $sources
     */
    public static function putCachedContent(
        string $cacheKey,
        string $endpoint,
        string $topicNormalized,
        ?string $moduleTitle,
        string $language,
        array $content,
        array $sources = [],
        bool $isDemoSeed = false,
        ?int $ttlHoursOverride = null
    ): void {
        $ttlHours = max(1, $ttlHoursOverride ?? Env::int('CACHE_TTL_HOURS', 168));
        $expiresAt = $isDemoSeed ? null : gmdate('Y-m-d H:i:s', time() + ($ttlHours * 3600));
        $contentJson = json_encode($content, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '{}';
        $sourcesJson = $sources !== [] ? json_encode($sources, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : null;

        $pdo = Connection::get();
        if (Connection::driver() === 'mysql') {
            $stmt = $pdo->prepare(
                'INSERT INTO module_contents
                 (cache_key, endpoint, topic_normalized, module_title, language, is_demo_seed, content_json, sources_json, hit_count, expires_at, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, CURRENT_TIMESTAMP)
                 ON DUPLICATE KEY UPDATE
                   content_json = VALUES(content_json),
                   sources_json = VALUES(sources_json),
                   is_demo_seed = VALUES(is_demo_seed),
                   expires_at = VALUES(expires_at)'
            );
            $stmt->execute([
                $cacheKey,
                $endpoint,
                mb_substr($topicNormalized, 0, 255),
                $moduleTitle !== null ? mb_substr($moduleTitle, 0, 255) : null,
                substr($language, 0, 10),
                $isDemoSeed ? 1 : 0,
                $contentJson,
                $sourcesJson,
                $expiresAt,
            ]);
        } else {
            $stmt = $pdo->prepare(
                'INSERT INTO module_contents
                 (cache_key, endpoint, topic_normalized, module_title, language, is_demo_seed, content_json, sources_json, hit_count, expires_at, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, CURRENT_TIMESTAMP)
                 ON CONFLICT(cache_key) DO UPDATE SET
                   content_json = excluded.content_json,
                   sources_json = excluded.sources_json,
                   is_demo_seed = excluded.is_demo_seed,
                   expires_at = excluded.expires_at'
            );
            $stmt->execute([
                $cacheKey,
                $endpoint,
                mb_substr($topicNormalized, 0, 255),
                $moduleTitle !== null ? mb_substr($moduleTitle, 0, 255) : null,
                substr($language, 0, 10),
                $isDemoSeed ? 1 : 0,
                $contentJson,
                $sourcesJson,
                $expiresAt,
            ]);
        }

        self::writeL2($cacheKey, [
            'content' => $content,
            'sources' => $sources,
            'isDemoSeed' => $isDemoSeed,
        ]);
    }

    /**
     * @return array{content: array<string, mixed>, sources: array<int, array{title: string, url: string}>, isDemoSeed: bool}|null
     */
    private static function readL2(string $cacheKey): ?array
    {
        if (function_exists('apcu_fetch') && filter_var(ini_get('apc.enabled'), FILTER_VALIDATE_BOOLEAN)) {
            $ok = false;
            $val = apcu_fetch('icd_l2_' . $cacheKey, $ok);
            if ($ok && is_array($val)) {
                return $val;
            }
        }
        $file = self::l2FilePath($cacheKey);
        if (!is_file($file)) {
            return null;
        }
        if ((time() - (int) @filemtime($file)) > self::L2_TTL_SECONDS) {
            @unlink($file);
            return null;
        }
        $raw = @file_get_contents($file);
        if (!is_string($raw) || $raw === '') {
            return null;
        }
        $dec = json_decode($raw, true);
        return is_array($dec) ? $dec : null;
    }

    /**
     * @param array<string, mixed> $payload
     */
    private static function writeL2(string $cacheKey, array $payload): void
    {
        if (function_exists('apcu_store') && filter_var(ini_get('apc.enabled'), FILTER_VALIDATE_BOOLEAN)) {
            @apcu_store('icd_l2_' . $cacheKey, $payload, self::L2_TTL_SECONDS);
            return;
        }
        $file = self::l2FilePath($cacheKey);
        @file_put_contents($file, json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), LOCK_EX);
    }

    private static function l2FilePath(string $cacheKey): string
    {
        return rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . 'icd_l2_' . $cacheKey . '.json';
    }
}
