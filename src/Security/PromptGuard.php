<?php

declare(strict_types=1);

namespace App\Security;

use App\Config\Env;

/**
 * Mitigates OWASP LLM01 (Prompt Injection), LLM02 (Output Safety), and inter-step context tampering.
 */
final class PromptGuard
{
    /**
     * Neutralizes homonymous delimiter tags inside untrusted text and wraps it in XML tags.
     */
    public static function wrapUntrusted(string $tagName, string $content): string
    {
        $sanitized = preg_replace(
            '#<\s*/?\s*(untrusted_input|untrusted_material|user_topic|system|instruction)\b[^>]*>#i',
            '[tag-removed]',
            $content
        ) ?? $content;

        // Strip ASCII control characters except tab/newline
        $sanitized = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $sanitized) ?? $sanitized;

        return "<{$tagName}>\n" . trim($sanitized) . "\n</{$tagName}>";
    }

    public static function signMaterialContext(string $materialContext): string
    {
        return hash_hmac('sha256', 'material:' . $materialContext, Env::sessionSecret());
    }

    public static function verifyMaterialContext(string $materialContext, string $signature): bool
    {
        if ($materialContext === '' || $signature === '') {
            return false;
        }
        $expected = self::signMaterialContext($materialContext);
        return hash_equals($expected, $signature);
    }

    public static function sanitizeHttpsUrl(?string $url): ?string
    {
        if ($url === null) {
            return null;
        }
        $trimmed = trim($url);
        if ($trimmed === '') {
            return null;
        }
        $parts = parse_url($trimmed);
        if (!is_array($parts) || strtolower((string) ($parts['scheme'] ?? '')) !== 'https') {
            return null;
        }
        if (empty($parts['host'])) {
            return null;
        }
        return $trimmed;
    }
}
