<?php

declare(strict_types=1);

namespace App\Support;

use App\Config\Env;
use App\Database\Connection;

/**
 * Generates tailored Open Graph, Twitter Card, canonical, and description meta tags
 * for the landing page and public /share/:token(?m=:moduleId) links so social crawlers
 * receive accurate, XSS-safe previews without executing JavaScript.
 */
final class SocialMetaRenderer
{
    private const DEFAULT_ASSET_TAG = 'v20270106d';

    private const LOCALE_MAP = [
        'en' => 'en_US',
        'fr' => 'fr_FR',
        'es' => 'es_ES',
        'de' => 'de_DE',
        'it' => 'it_IT',
        'pt' => 'pt_BR',
        'nl' => 'nl_NL',
        'ja' => 'ja_JP',
        'ko' => 'ko_KR',
        'zh' => 'zh_CN',
        'ar' => 'ar_AR',
        'he' => 'he_IL',
        'fa' => 'fa_IR',
        'ur' => 'ur_PK',
    ];

    public static function extractAssetTag(string $templateHtml): string
    {
        if (preg_match('#/assets/(v[0-9A-Za-z]+)/#', $templateHtml, $m) === 1) {
            return $m[1];
        }
        return self::DEFAULT_ASSET_TAG;
    }

    /**
     * @return array<string, string>
     */
    public static function buildHomeMeta(
        string $lang = 'en',
        ?string $baseUrl = null,
        string $assetTag = self::DEFAULT_ASSET_TAG
    ): array {
        $base = rtrim($baseUrl ?? Env::appUrl(), '/');
        $isFr = str_starts_with(strtolower(trim($lang)), 'fr');
        $imageUrl = $base . '/assets/' . $assetTag . '/og-image.png';

        if ($isFr) {
            $title = 'iCanDiscover — Moteur d’apprentissage visuel par Skill Graph';
            $description = 'Transformez n’importe quel sujet, photo, PDF, article ou vidéo en un Skill Graph illustré avec modules sourcés, schémas interactifs et quiz adaptatifs.';
            $imageAlt = 'Aperçu interactif du Skill Graph iCanDiscover : étapes d’apprentissage visuelles, schémas SVG cliquables et quiz adaptatifs.';
            return [
                'lang' => 'fr',
                'title' => $title,
                'description' => $description,
                'robots' => 'index, follow',
                'canonical' => $base . '/',
                'ogType' => 'website',
                'ogLocale' => 'fr_FR',
                'ogLocaleAlt' => 'en_US',
                'ogUrl' => $base . '/',
                'ogTitle' => $title,
                'ogDescription' => $description,
                'ogImage' => $imageUrl,
                'ogImageAlt' => $imageAlt,
                'twitterTitle' => $title,
                'twitterDescription' => $description,
                'twitterImage' => $imageUrl,
                'twitterImageAlt' => $imageAlt,
            ];
        }

        $title = 'iCanDiscover — Adaptive Skill Graph Learning Engine';
        $description = 'Turn any topic, photo, PDF, article, or video into an illustrated Skill Graph with grounded modules, interactive diagrams, and adaptive quizzes.';
        $imageAlt = 'iCanDiscover interactive Skill Graph preview showing visual learning steps, clickable SVG diagrams, and adaptive quick checks.';
        return [
            'lang' => 'en',
            'title' => $title,
            'description' => $description,
            'robots' => 'index, follow',
            'canonical' => $base . '/',
            'ogType' => 'website',
            'ogLocale' => 'en_US',
            'ogLocaleAlt' => 'fr_FR',
            'ogUrl' => $base . '/',
            'ogTitle' => $title,
            'ogDescription' => $description,
            'ogImage' => $imageUrl,
            'ogImageAlt' => $imageAlt,
            'twitterTitle' => $title,
            'twitterDescription' => $description,
            'twitterImage' => $imageUrl,
            'twitterImageAlt' => $imageAlt,
        ];
    }

    /**
     * @param array<string, mixed>|null $shareRow
     * @return array<string, string>
     */
    public static function buildShareMeta(
        string $token,
        ?array $shareRow,
        ?string $moduleId = null,
        ?string $baseUrl = null,
        string $assetTag = self::DEFAULT_ASSET_TAG
    ): array {
        $base = rtrim($baseUrl ?? Env::appUrl(), '/');
        $cleanToken = preg_replace('/[^A-Za-z0-9]/', '', $token) ?: '';
        $imageUrl = $base . '/assets/' . $assetTag . '/og-image.png';
        $shareUrl = $base . '/share/' . rawurlencode($cleanToken);

        if ($shareRow === null) {
            $title = 'Shared Skill Graph — iCanDiscover';
            $description = 'Explore interactive visual Skill Graphs, clickable SVG diagrams, and adaptive mastery checks on iCanDiscover.';
            $imageAlt = 'iCanDiscover shared interactive Skill Graph preview.';
            return [
                'lang' => 'en',
                'title' => $title,
                'description' => $description,
                'robots' => 'noindex, nofollow',
                'canonical' => $shareUrl,
                'ogType' => 'website',
                'ogLocale' => 'en_US',
                'ogLocaleAlt' => 'fr_FR',
                'ogUrl' => $shareUrl,
                'ogTitle' => $title,
                'ogDescription' => $description,
                'ogImage' => $imageUrl,
                'ogImageAlt' => $imageAlt,
                'twitterTitle' => $title,
                'twitterDescription' => $description,
                'twitterImage' => $imageUrl,
                'twitterImageAlt' => $imageAlt,
            ];
        }

        $roadmapTitle = self::cleanText((string) ($shareRow['title'] ?? $shareRow['topic'] ?? 'Skill Graph'), 80);
        if ($roadmapTitle === '') {
            $roadmapTitle = 'Skill Graph';
        }

        $rawLang = strtolower(trim((string) ($shareRow['language'] ?? 'en')));
        $langCode = preg_match('/^[a-z]{2}/', $rawLang, $lm) === 1 ? $lm[0] : 'en';
        $isFr = $langCode === 'fr';
        $ogLocale = self::LOCALE_MAP[$langCode] ?? 'en_US';
        $ogLocaleAlt = $isFr ? 'en_US' : 'fr_FR';

        $graph = [];
        if (isset($shareRow['graph_json']) && is_string($shareRow['graph_json'])) {
            $decoded = json_decode($shareRow['graph_json'], true);
            if (is_array($decoded)) {
                $graph = $decoded;
            }
        } elseif (isset($shareRow['graph']) && is_array($shareRow['graph'])) {
            $graph = $shareRow['graph'];
        }

        $modules = is_array($graph['modules'] ?? null) ? $graph['modules'] : [];
        $stepCount = 0;
        $sumMinutes = 0;
        $matchedMod = null;
        $cleanModId = is_string($moduleId) ? trim($moduleId) : '';

        foreach ($modules as $mod) {
            if (!is_array($mod)) {
                continue;
            }
            $isRem = (bool) ($mod['isRemediation'] ?? false);
            if (!$isRem) {
                $stepCount++;
                $sumMinutes += max(0, (int) ($mod['estimatedMinutes'] ?? 0));
            }
            if ($cleanModId !== '' && (string) ($mod['id'] ?? '') === $cleanModId) {
                $matchedMod = $mod;
            }
        }

        $estMinutes = (int) ($graph['estimatedTotalMinutes'] ?? 0);
        if ($estMinutes <= 0) {
            $estMinutes = $sumMinutes;
        }

        $timingEn = $stepCount > 0
            ? ($estMinutes > 0 ? "{$stepCount} visual steps (~{$estMinutes} min)" : "{$stepCount} visual steps")
            : 'interactive visual steps';
        $timingFr = $stepCount > 0
            ? ($estMinutes > 0 ? "{$stepCount} étapes visuelles (~{$estMinutes} min)" : "{$stepCount} étapes visuelles")
            : 'étapes visuelles interactives';

        if (is_array($matchedMod)) {
            $modIdStr = (string) ($matchedMod['id'] ?? '');
            $modTitle = self::cleanText((string) ($matchedMod['title'] ?? ''), 65);
            $modObjective = self::cleanText((string) ($matchedMod['objective'] ?? ''), 125);
            $pageUrl = $shareUrl . '?m=' . rawurlencode($modIdStr);

            $title = self::truncate("{$modTitle} — {$roadmapTitle} | iCanDiscover", 96);
            if ($isFr) {
                $prefix = $modObjective !== '' ? $modObjective : "Module « {$modTitle} »";
                $description = self::truncate("{$prefix} · Parcours « {$roadmapTitle} » sur iCanDiscover ({$timingFr}).", 190);
                $imageAlt = self::truncate("{$modTitle} — Module interactif du parcours « {$roadmapTitle} » sur iCanDiscover.", 160);
            } else {
                $prefix = $modObjective !== '' ? $modObjective : "Module \"{$modTitle}\"";
                $description = self::truncate("{$prefix} · Step in \"{$roadmapTitle}\" on iCanDiscover ({$timingEn}).", 190);
                $imageAlt = self::truncate("{$modTitle} — Interactive module from \"{$roadmapTitle}\" on iCanDiscover.", 160);
            }
        } else {
            $pageUrl = $shareUrl;
            $title = self::truncate("{$roadmapTitle} — iCanDiscover", 90);
            if ($isFr) {
                $description = self::truncate("Découvre le Skill Graph « {$roadmapTitle} » sur iCanDiscover : {$timingFr} avec schémas SVG cliquables et quiz adaptatifs.", 190);
                $imageAlt = self::truncate("Skill Graph iCanDiscover : {$roadmapTitle} ({$timingFr}).", 160);
            } else {
                $description = self::truncate("Explore the \"{$roadmapTitle}\" Skill Graph on iCanDiscover: {$timingEn} with clickable SVG diagrams and adaptive quick checks.", 190);
                $imageAlt = self::truncate("iCanDiscover Skill Graph for \"{$roadmapTitle}\" ({$timingEn}).", 160);
            }
        }

        return [
            'lang' => $langCode,
            'title' => $title,
            'description' => $description,
            'robots' => 'noindex, nofollow',
            'canonical' => $pageUrl,
            'ogType' => 'article',
            'ogLocale' => $ogLocale,
            'ogLocaleAlt' => $ogLocaleAlt,
            'ogUrl' => $pageUrl,
            'ogTitle' => $title,
            'ogDescription' => $description,
            'ogImage' => $imageUrl,
            'ogImageAlt' => $imageAlt,
            'twitterTitle' => $title,
            'twitterDescription' => $description,
            'twitterImage' => $imageUrl,
            'twitterImageAlt' => $imageAlt,
        ];
    }

    /**
     * @return array<string, mixed>|null
     */
    public static function fetchPublicShareRow(string $token): ?array
    {
        if (preg_match('/^[a-f0-9]{16,32}$/i', $token) !== 1) {
            return null;
        }
        try {
            $pdo = Connection::get();
            $stmt = $pdo->prepare(
                'SELECT title, topic, language, level, depth_mode, progress_pct, graph_json
                 FROM roadmaps
                 WHERE share_token = ? AND is_public_share = 1
                 LIMIT 1'
            );
            $stmt->execute([$token]);
            $row = $stmt->fetch();
            return is_array($row) ? $row : null;
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * @param array<string, string> $meta
     */
    public static function renderHtmlWithMeta(string $templateHtml, array $meta): string
    {
        $esc = static fn(string $v): string => htmlspecialchars($v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');

        $html = $templateHtml;
        if (!empty($meta['lang'])) {
            $langEsc = $esc($meta['lang']);
            $html = self::replaceOnce($html, '#<html\s+lang="[^"]*"#i', '<html lang="' . $langEsc . '"');
        }
        if (isset($meta['title'])) {
            $html = self::replaceOnce($html, '#<title>.*?</title>#is', '<title>' . $esc($meta['title']) . '</title>');
        }

        $nameMap = [
            'robots' => $meta['robots'] ?? null,
            'description' => $meta['description'] ?? null,
            'twitter:title' => $meta['twitterTitle'] ?? null,
            'twitter:description' => $meta['twitterDescription'] ?? null,
            'twitter:image' => $meta['twitterImage'] ?? null,
            'twitter:image:alt' => $meta['twitterImageAlt'] ?? null,
        ];
        foreach ($nameMap as $name => $val) {
            if ($val !== null) {
                $html = self::replaceMetaContent($html, 'name', $name, $esc($val));
            }
        }

        $propMap = [
            'og:type' => $meta['ogType'] ?? null,
            'og:locale' => $meta['ogLocale'] ?? null,
            'og:locale:alternate' => $meta['ogLocaleAlt'] ?? null,
            'og:url' => $meta['ogUrl'] ?? null,
            'og:title' => $meta['ogTitle'] ?? null,
            'og:description' => $meta['ogDescription'] ?? null,
            'og:image' => $meta['ogImage'] ?? null,
            'og:image:secure_url' => $meta['ogImage'] ?? null,
            'og:image:alt' => $meta['ogImageAlt'] ?? null,
        ];
        foreach ($propMap as $prop => $val) {
            if ($val !== null) {
                $html = self::replaceMetaContent($html, 'property', $prop, $esc($val));
            }
        }

        if (isset($meta['canonical'])) {
            $canonEsc = $esc($meta['canonical']);
            $html = self::replaceOnce(
                $html,
                '#<link\s+rel="canonical"\s+href="[^"]*"\s*/?>#i',
                '<link rel="canonical" href="' . $canonEsc . '">'
            );
        }

        return $html;
    }

    public static function renderHomePage(string $publicDir, string $lang = 'en', ?string $baseUrl = null): string
    {
        $templatePath = $publicDir . '/index.html';
        $templateHtml = is_file($templatePath) ? (string) file_get_contents($templatePath) : '';
        if ($templateHtml === '') {
            return '';
        }
        $assetTag = self::extractAssetTag($templateHtml);
        $meta = self::buildHomeMeta($lang, $baseUrl, $assetTag);
        return self::renderHtmlWithMeta($templateHtml, $meta);
    }

    public static function renderSharePage(string $publicDir, string $token, ?string $moduleId = null, ?string $baseUrl = null): string
    {
        $templatePath = $publicDir . '/index.html';
        $templateHtml = is_file($templatePath) ? (string) file_get_contents($templatePath) : '';
        if ($templateHtml === '') {
            return '';
        }
        $assetTag = self::extractAssetTag($templateHtml);
        $shareRow = self::fetchPublicShareRow($token);
        $meta = self::buildShareMeta($token, $shareRow, $moduleId, $baseUrl, $assetTag);
        return self::renderHtmlWithMeta($templateHtml, $meta);
    }

    private static function replaceOnce(string $subject, string $pattern, string $replacement): string
    {
        $res = preg_replace_callback(
            $pattern,
            static fn(array $m): string => $replacement,
            $subject,
            1
        );
        return is_string($res) ? $res : $subject;
    }

    private static function replaceMetaContent(string $html, string $attr, string $key, string $escapedValue): string
    {
        $quotedKey = preg_quote($key, '#');
        $pattern = '#<meta\s+' . $attr . '="' . $quotedKey . '"\s+content="[^"]*"\s*/?>#i';
        $replacement = '<meta ' . $attr . '="' . $key . '" content="' . $escapedValue . '">';
        return self::replaceOnce($html, $pattern, $replacement);
    }

    private static function cleanText(string $text, int $maxLen): string
    {
        $normalized = trim((string) preg_replace('/\s+/u', ' ', $text));
        return self::truncate($normalized, $maxLen);
    }

    private static function truncate(string $text, int $maxLen): string
    {
        if (mb_strlen($text, 'UTF-8') <= $maxLen) {
            return $text;
        }
        $slice = rtrim(mb_substr($text, 0, max(1, $maxLen - 1), 'UTF-8'));
        $lastSpace = mb_strrpos($slice, ' ', 0, 'UTF-8');
        if (is_int($lastSpace) && $lastSpace >= (int) floor($maxLen * 0.55)) {
            $slice = rtrim(mb_substr($slice, 0, $lastSpace, 'UTF-8'));
        }
        return $slice . '…';
    }
}
