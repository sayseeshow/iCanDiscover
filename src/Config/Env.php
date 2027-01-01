<?php

declare(strict_types=1);

namespace App\Config;

/**
 * Reads runtime configuration exclusively from server environment variables
 * (never from on-disk .env files).
 */
final class Env
{
    /** @var array<string, string> */
    private static array $overrides = [];

    public static function setOverride(string $key, ?string $value): void
    {
        if ($value === null) {
            unset(self::$overrides[$key]);
            return;
        }
        self::$overrides[$key] = $value;
    }

    public static function clearOverrides(): void
    {
        self::$overrides = [];
    }

    public static function get(string $key, ?string $default = null): ?string
    {
        if (array_key_exists($key, self::$overrides)) {
            $val = self::$overrides[$key];
            return $val === '' ? $default : $val;
        }

        if (isset($_ENV[$key]) && is_string($_ENV[$key]) && $_ENV[$key] !== '') {
            return $_ENV[$key];
        }

        if (isset($_SERVER[$key]) && is_string($_SERVER[$key]) && $_SERVER[$key] !== '') {
            return $_SERVER[$key];
        }

        $val = getenv($key);
        if (is_string($val) && $val !== '') {
            return $val;
        }

        return $default;
    }

    public static function bool(string $key, bool $default = false): bool
    {
        $val = self::get($key);
        if ($val === null) {
            return $default;
        }
        $normalized = strtolower(trim($val));
        if (in_array($normalized, ['1', 'true', 'yes', 'on'], true)) {
            return true;
        }
        if (in_array($normalized, ['0', 'false', 'no', 'off'], true)) {
            return false;
        }
        return $default;
    }

    public static function int(string $key, int $default = 0): int
    {
        $val = self::get($key);
        if ($val === null || !is_numeric(trim($val))) {
            return $default;
        }
        return (int) trim($val);
    }

    /**
     * @param string[] $default
     * @return string[]
     */
    public static function csv(string $key, array $default = []): array
    {
        $val = self::get($key);
        if ($val === null) {
            return $default;
        }
        $items = array_filter(array_map('trim', explode(',', $val)), static fn(string $s): bool => $s !== '');
        return $items !== [] ? array_values($items) : $default;
    }

    public static function appEnv(): string
    {
        return strtolower((string) self::get('APP_ENV', 'production'));
    }

    public static function isProduction(): bool
    {
        return self::appEnv() === 'production';
    }

    public static function isDebug(): bool
    {
        return self::bool('APP_DEBUG', false);
    }

    public static function appUrl(): string
    {
        return rtrim((string) self::get('APP_URL', 'https://icandiscover.com'), '/');
    }

    /**
     * @return string[]
     */
    public static function allowedOrigins(): array
    {
        return self::csv('ALLOWED_ORIGINS', [self::appUrl()]);
    }

    public static function sessionSecret(): string
    {
        $secret = self::get('SESSION_SECRET');
        if ($secret !== null && strlen($secret) >= 16) {
            return $secret;
        }
        if (!self::isProduction()) {
            // Ephemeral per-process fallback for local dev/tests only when SESSION_SECRET is unset
            static $devSecret = null;
            if ($devSecret === null) {
                $devSecret = bin2hex(random_bytes(32));
            }
            return $devSecret;
        }
        throw new \RuntimeException('SESSION_SECRET environment variable is not configured.');
    }

    public static function voiceMode(): string
    {
        $mode = strtolower((string) self::get('ENABLE_VOICE_MODE', 'false'));
        return in_array($mode, ['standard', 'live'], true) ? $mode : 'false';
    }
}
