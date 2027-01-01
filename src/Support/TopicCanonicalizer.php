<?php

declare(strict_types=1);

namespace App\Support;

/**
 * Deterministic topic normalization, Try Demo canonical resolution, and
 * collision-free SHA-256 cache key generation.
 */
final class TopicCanonicalizer
{
    private const STOPWORDS = [
        'the', 'a', 'an', 'of', 'for', 'to', 'in', 'on', 'with', 'about', 'learn', 'basics', 'introduction', 'intro',
        'le', 'la', 'les', 'un', 'une', 'des', 'de', 'du', 'pour', 'sur', 'avec', 'comprendre', 'apprendre', 'bases',
    ];

    /** @var array<string, array{slug: string, labelEn: string, labelFr: string, icon: string, grounding: bool, codeVerification: bool}> */
    public const DEMO_TOPICS = [
        'cybersecurity-basics' => [
            'slug' => 'cybersecurity-basics',
            'labelEn' => 'Cybersecurity Basics',
            'labelFr' => 'Bases de la cybersécurité',
            'icon' => 'shield',
            'grounding' => true,
            'codeVerification' => false,
        ],
        'circular-economy' => [
            'slug' => 'circular-economy',
            'labelEn' => 'Circular Economy',
            'labelFr' => "Comprendre l'économie circulaire",
            'icon' => 'recycle',
            'grounding' => true,
            'codeVerification' => false,
        ],
        'python-for-data' => [
            'slug' => 'python-for-data',
            'labelEn' => 'Python for Data',
            'labelFr' => 'Python pour la data',
            'icon' => 'code',
            'grounding' => false,
            'codeVerification' => true,
        ],
    ];

    private const DEMO_ALIASES = [
        'cybersecurity basics' => 'cybersecurity-basics',
        'bases de la cybersecurite' => 'cybersecurity-basics',
        'cybersecurity' => 'cybersecurity-basics',
        'cybersecurite' => 'cybersecurity-basics',
        'circular economy' => 'circular-economy',
        'comprendre l economie circulaire' => 'circular-economy',
        'economie circulaire' => 'circular-economy',
        'python for data' => 'python-for-data',
        'python pour la data' => 'python-for-data',
        'python data' => 'python-for-data',
    ];

    public static function normalize(string $text): string
    {
        $s = trim(mb_strtolower($text));
        if ($s === '') {
            return '';
        }

        // Fold common Latin accents deterministically without relying on system locales
        $s = strtr($s, [
            'à' => 'a', 'á' => 'a', 'â' => 'a', 'ã' => 'a', 'ä' => 'a', 'å' => 'a',
            'ç' => 'c', 'è' => 'e', 'é' => 'e', 'ê' => 'e', 'ë' => 'e',
            'ì' => 'i', 'í' => 'i', 'î' => 'i', 'ï' => 'i',
            'ñ' => 'n', 'ò' => 'o', 'ó' => 'o', 'ô' => 'o', 'õ' => 'o', 'ö' => 'o',
            'ù' => 'u', 'ú' => 'u', 'û' => 'u', 'ü' => 'u', 'ý' => 'y', 'ÿ' => 'y',
            'œ' => 'oe', 'æ' => 'ae', '’' => ' ', "'" => ' ',
        ]);

        $plain = preg_replace('/[^\p{L}\p{N}\s]+/u', ' ', $s) ?? $s;
        $plain = trim(preg_replace('/\s+/u', ' ', $plain) ?? $plain);

        if (isset(self::DEMO_ALIASES[$plain])) {
            return self::DEMO_ALIASES[$plain];
        }

        $tokens = array_values(array_filter(
            explode(' ', $plain),
            static fn(string $w): bool => $w !== '' && !in_array($w, self::STOPWORDS, true)
        ));

        $reduced = $tokens !== [] ? implode(' ', $tokens) : $plain;
        if (isset(self::DEMO_ALIASES[$reduced])) {
            return self::DEMO_ALIASES[$reduced];
        }

        return mb_substr($reduced, 0, 255);
    }

    public static function resolveDemoSlug(string $topic): ?string
    {
        $norm = self::normalize($topic);
        return isset(self::DEMO_TOPICS[$norm]) ? $norm : null;
    }

    public static function slugify(string $text): string
    {
        $norm = self::normalize($text);
        $slug = preg_replace('/[^a-z0-9]+/', '-', $norm) ?? '';
        return trim($slug, '-');
    }

    /**
     * @param array<int, array<string, mixed>> $answers
     */
    public static function buildCacheKey(
        string $endpoint,
        string $topic,
        string $moduleTitleOrId,
        string $depthMode,
        string $level,
        array $answers,
        string $language,
        bool $groundingEnabled,
        bool $codeVerificationEnabled,
        ?string $sourceUrl = null
    ): string {
        $topicCanonical = self::normalize($topic);
        $moduleSlug = $moduleTitleOrId !== '' ? self::slugify($moduleTitleOrId) : '';
        $answersJson = json_encode($answers, JSON_UNESCAPED_SLASHES) ?: '[]';
        $answersHash = hash('sha256', $answersJson);
        $sourceUrlHash = $sourceUrl !== null && $sourceUrl !== '' ? hash('sha256', trim($sourceUrl)) : 'none';

        $composite = implode('|', [
            strtolower($endpoint),
            $topicCanonical,
            $moduleSlug,
            $depthMode,
            $level,
            $answersHash,
            strtolower($language),
            $groundingEnabled ? 'g1' : 'g0',
            $codeVerificationEnabled ? 'c1' : 'c0',
            $sourceUrlHash,
        ]);

        return hash('sha256', $composite);
    }
}
