<?php

declare(strict_types=1);

namespace App\Http;

use App\Config\Env;
use App\Database\Connection;
use PDO;

/**
 * Triple-barrier rate limiter backed by MariaDB / SQLite `rate_limits`:
 * 1. Per-tenant general API RPM (`USER_RPM_LIMIT`, default 15/min) and generation RPM (6/min) + daily cap (`MAX_DAILY_GENERATIONS`, default 80)
 * 2. Global Gemini outbound RPM (`GLOBAL_RPM_LIMIT`, default 120/min)
 * 3. `forceLive` anti-abuse cap (max 2 live regenerations per tenant per 10 minutes)
 */
final class RateLimiter
{
    public static function tenantHash(string $tenantId, string $ip): string
    {
        return hash('sha256', $tenantId . '|' . $ip);
    }

    public static function checkGeneralApi(string $tenantId, string $ip): void
    {
        $limit = max(1, Env::int('USER_RPM_LIMIT', 15));
        $hash = self::tenantHash($tenantId, $ip);
        $minute = gmdate('YmdHi');
        $key = 'tenant:' . $hash . ':api:' . $minute;
        $expiresAt = gmdate('Y-m-d H:i:s', time() + 120);

        $hits = self::increment($key, $expiresAt);
        if ($hits > $limit) {
            Response::error('RATE_LIMITED', 'Too many requests. Please wait a moment or try a cached demo.', 429, 60);
        }
    }

    public static function checkForceLive(string $tenantId, string $ip): void
    {
        $hash = self::tenantHash($tenantId, $ip);
        $bucket = (int) floor(time() / 600);
        $key = 'forcelive:' . $hash . ':10m:' . $bucket;
        $expiresAt = gmdate('Y-m-d H:i:s', time() + 660);

        $hits = self::increment($key, $expiresAt);
        if ($hits > 2) {
            Response::error(
                'RATE_LIMITED',
                'Live regeneration limit reached (max 2 per 10 minutes). Cached modules remain available.',
                429,
                300
            );
        }
    }

    /**
     * Checks generation RPM, daily cap, and global outbound Gemini RPM.
     * Should be invoked only when a real Gemini API call is required (bypassed on demo cache hits).
     */
    public static function checkGeminiGeneration(string $tenantId, string $ip): void
    {
        $hash = self::tenantHash($tenantId, $ip);
        $minute = gmdate('YmdHi');
        $day = gmdate('Ymd');

        // Per-tenant generation RPM (6/min)
        $genKey = 'tenant:' . $hash . ':gen:' . $minute;
        $genHits = self::increment($genKey, gmdate('Y-m-d H:i:s', time() + 120));
        if ($genHits > 6) {
            Response::error(
                'RATE_LIMITED',
                'Generation rate limit reached (6 per minute). Try a cached demo or wait briefly.',
                429,
                45
            );
        }

        // Per-tenant daily generation cap
        $dailyLimit = max(1, Env::int('MAX_DAILY_GENERATIONS', 80));
        $dayKey = 'tenant:' . $hash . ':day:' . $day;
        $dayHits = self::increment($dayKey, gmdate('Y-m-d H:i:s', strtotime('tomorrow UTC') + 60));
        if ($dayHits > $dailyLimit) {
            Response::error(
                'RATE_LIMITED',
                'Daily AI generation limit reached. Instant Demo scenarios remain available.',
                429,
                3600
            );
        }

        // Global Gemini outbound RPM (120/min)
        $globalLimit = max(1, Env::int('GLOBAL_RPM_LIMIT', 120));
        $globalKey = 'global:gemini:' . $minute;
        $globalHits = self::increment($globalKey, gmdate('Y-m-d H:i:s', time() + 120));
        if ($globalHits > $globalLimit) {
            Response::error(
                'RATE_LIMITED',
                'Service is experiencing high demand. Please retry shortly or explore a Try Demo topic.',
                429,
                30
            );
        }
    }

    /**
     * Dedicated TTS rate limit (12/min per tenant) so multi-chunk module audio
     * does not collide with the 6/min roadmap/module generation bucket.
     */
    public static function checkVoiceTts(string $tenantId, string $ip): void
    {
        $hash = self::tenantHash($tenantId, $ip);
        $minute = gmdate('YmdHi');
        $day = gmdate('Ymd');

        $ttsKey = 'tenant:' . $hash . ':tts:' . $minute;
        $ttsHits = self::increment($ttsKey, gmdate('Y-m-d H:i:s', time() + 120));
        if ($ttsHits > 12) {
            Response::error(
                'RATE_LIMITED',
                'Audio synthesis rate limit reached. Please wait briefly.',
                429,
                30
            );
        }

        $dailyLimit = max(1, Env::int('MAX_DAILY_GENERATIONS', 80));
        $dayKey = 'tenant:' . $hash . ':day:' . $day;
        $dayHits = self::increment($dayKey, gmdate('Y-m-d H:i:s', strtotime('tomorrow UTC') + 60));
        if ($dayHits > $dailyLimit) {
            Response::error(
                'RATE_LIMITED',
                'Daily AI generation limit reached. Instant Demo scenarios remain available.',
                429,
                3600
            );
        }

        $globalLimit = max(1, Env::int('GLOBAL_RPM_LIMIT', 120));
        $globalKey = 'global:gemini:' . $minute;
        $globalHits = self::increment($globalKey, gmdate('Y-m-d H:i:s', time() + 120));
        if ($globalHits > $globalLimit) {
            Response::error(
                'RATE_LIMITED',
                'Service is experiencing high demand. Please retry shortly or explore a Try Demo topic.',
                429,
                30
            );
        }
    }

    public static function increment(string $bucketKey, string $expiresAt): int
    {
        $pdo = Connection::get();
        $driver = Connection::driver();

        // Purge expired buckets probabilistically (1% on writes)
        if (random_int(1, 100) === 1) {
            try {
                $pdo->exec('DELETE FROM rate_limits WHERE expires_at < CURRENT_TIMESTAMP');
            } catch (\Throwable) {
                // Non-critical cleanup
            }
        }

        if ($driver === 'mysql') {
            $stmt = $pdo->prepare(
                'INSERT INTO rate_limits (bucket_key, hits, expires_at) VALUES (?, 1, ?)
                 ON DUPLICATE KEY UPDATE hits = IF(expires_at < CURRENT_TIMESTAMP, 1, hits + 1),
                 expires_at = IF(expires_at < CURRENT_TIMESTAMP, VALUES(expires_at), expires_at)'
            );
            $stmt->execute([$bucketKey, $expiresAt]);
        } else {
            $stmt = $pdo->prepare(
                "INSERT INTO rate_limits (bucket_key, hits, expires_at) VALUES (?, 1, ?)
                 ON CONFLICT(bucket_key) DO UPDATE SET
                   hits = CASE WHEN rate_limits.expires_at < CURRENT_TIMESTAMP THEN 1 ELSE rate_limits.hits + 1 END,
                   expires_at = CASE WHEN rate_limits.expires_at < CURRENT_TIMESTAMP THEN excluded.expires_at ELSE rate_limits.expires_at END"
            );
            $stmt->execute([$bucketKey, $expiresAt]);
        }

        $sel = $pdo->prepare('SELECT hits FROM rate_limits WHERE bucket_key = ?');
        $sel->execute([$bucketKey]);
        return (int) ($sel->fetchColumn() ?: 1);
    }
}
