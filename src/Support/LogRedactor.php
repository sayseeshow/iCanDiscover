<?php

declare(strict_types=1);

namespace App\Support;

/**
 * Redacts API keys, OAuth secrets, bearer tokens, DSN credentials, and cookies
 * before any error message or diagnostic string reaches server logs.
 */
final class LogRedactor
{
    public static function redact(string $input): string
    {
        $patterns = [
            // Google AI Studio / Cloud API keys
            '/AIza[0-9A-Za-z_\-]{16,}/' => '[REDACTED_GOOGLE_KEY]',
            // Google OAuth client secrets
            '/GOCSPX-[0-9A-Za-z_\-]+/' => '[REDACTED_OAUTH_SECRET]',
            // Bearer / Authorization tokens
            '/(Authorization\s*:\s*Bearer\s+)[^\s"\']+/i' => '$1[REDACTED_TOKEN]',
            '/\bBearer\s+[A-Za-z0-9\-._~+\/]+=*/i' => 'Bearer [REDACTED_TOKEN]',
            // x-goog-api-key header values
            '/(x-goog-api-key\s*[:=]\s*)[^\s"\',;]+/i' => '$1[REDACTED_API_KEY]',
            // client_secret / refresh_token / access_token / id_token / password in query or JSON
            '/("(?:client_secret|api_key|apiKey|password|passwd|secret|access_token|refresh_token|id_token|session_secret)"\s*:\s*")[^"]+(")/i' => '$1[REDACTED]$2',
            '/((?:client_secret|api_key|password|passwd|secret|access_token|refresh_token|key)=)[^&\s"\']+/i' => '$1[REDACTED]',
            // PDO / SQL DSN passwords
            '/(mysql|pgsql|mariadb):\/\/([^:\s]+):([^@\s]+)@/i' => '$1://$2:[REDACTED]@',
            '/(password|pwd)\s*=\s*[^;\s"\']+/i' => '$1=[REDACTED]',
            // Cookie header values
            '/(Cookie\s*:\s*)[^\r\n]+/i' => '$1[REDACTED_COOKIE]',
        ];

        $redacted = $input;
        foreach ($patterns as $pattern => $replacement) {
            $result = preg_replace($pattern, $replacement, $redacted);
            if (is_string($result)) {
                $redacted = $result;
            }
        }

        // Also mask any configured runtime secret values if present in message
        $secretVars = ['GEMINI_API_KEY', 'DB_PASS', 'GOOGLE_CLIENT_SECRET', 'SESSION_SECRET'];
        foreach ($secretVars as $var) {
            $val = \App\Config\Env::get($var);
            if ($val !== null && strlen($val) >= 6) {
                $redacted = str_replace($val, '[REDACTED]', $redacted);
            }
        }

        return $redacted;
    }

    public static function logError(string $context, \Throwable $e): void
    {
        $msg = sprintf(
            '[iCanDiscover] %s: %s (%s:%d)',
            $context,
            self::redact($e->getMessage()),
            basename($e->getFile()),
            $e->getLine()
        );
        error_log($msg);
    }
}
