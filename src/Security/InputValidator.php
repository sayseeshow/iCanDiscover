<?php

declare(strict_types=1);

namespace App\Security;

use App\Config\Env;

/**
 * Validates input bounds, YouTube/web URLs (anti-SSRF), and uploaded files
 * via magic bytes (finfo_file), image decompression-bomb protection, and pure-PHP PDF page counting.
 */
final class InputValidator
{
    public const MAX_TOPIC_CHARS = 500;
    public const MAX_ANSWERS = 5;
    public const MAX_ANSWER_CHARS = 200;
    public const MAX_FAILED_CONCEPTS = 8;
    public const MAX_CONCEPT_CHARS = 80;
    public const MAX_ANALOGY_CHARS = 600;
    public const MAX_MODULE_SUMMARY_CHARS = 1200;
    public const MAX_FOCUSED_NODE_CHARS = 120;
    public const MAX_IMAGE_PIXELS = 25000000; // 25 MP decompression bomb cap

    public static function validateTopic(string $topic): string
    {
        $clean = trim(preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $topic) ?? '');
        if ($clean === '' || mb_strlen($clean) > self::MAX_TOPIC_CHARS) {
            throw new \InvalidArgumentException('Topic must be between 1 and 500 characters.');
        }
        return $clean;
    }

    public static function validateLanguage(?string $lang, string $default = 'en'): string
    {
        if ($lang === null || trim($lang) === '') {
            return $default;
        }
        $clean = strtolower(trim($lang));
        if (preg_match('/^[a-z]{2}(-[a-z]{2})?$/', $clean) !== 1) {
            return $default;
        }
        return substr($clean, 0, 2);
    }

    public static function validateDepthMode(?string $mode): string
    {
        return $mode === 'express' ? 'express' : 'standard';
    }

    public static function validateLevel(?string $level): string
    {
        $allowed = ['beginner', 'intermediate', 'advanced'];
        $clean = strtolower(trim((string) $level));
        return in_array($clean, $allowed, true) ? $clean : 'beginner';
    }

    /**
     * @param mixed $answers
     * @return array<int, array{id: string, question?: string, answer: string}>
     */
    public static function validateAnswers(mixed $answers): array
    {
        if ($answers === null) {
            return [];
        }
        if (!is_array($answers) || count($answers) > self::MAX_ANSWERS) {
            throw new \InvalidArgumentException('Invalid scoping answers list (max 5 items).');
        }
        $out = [];
        foreach ($answers as $item) {
            if (!is_array($item)) {
                throw new \InvalidArgumentException('Invalid answer entry.');
            }
            $id = trim((string) ($item['id'] ?? ''));
            $ans = trim((string) ($item['answer'] ?? ($item['label'] ?? '')));
            if ($id === '' || $ans === '' || mb_strlen($ans) > self::MAX_ANSWER_CHARS || mb_strlen($id) > 64) {
                throw new \InvalidArgumentException('Answer entry exceeds length limits.');
            }
            $out[] = [
                'id' => $id,
                'question' => isset($item['question']) ? mb_substr(trim((string) $item['question']), 0, 200) : '',
                'answer' => $ans,
            ];
        }
        return $out;
    }

    /**
     * @param mixed $concepts
     * @return string[]
     */
    public static function validateFailedConcepts(mixed $concepts): array
    {
        if (!is_array($concepts) || count($concepts) === 0 || count($concepts) > self::MAX_FAILED_CONCEPTS) {
            throw new \InvalidArgumentException('failedConcepts must contain 1 to 8 entries.');
        }
        $out = [];
        foreach ($concepts as $c) {
            $val = trim((string) $c);
            if ($val === '' || mb_strlen($val) > self::MAX_CONCEPT_CHARS) {
                throw new \InvalidArgumentException('Each failed concept must be 1 to 80 characters.');
            }
            $out[] = $val;
        }
        return $out;
    }

    public static function validateBoundedText(mixed $value, int $maxChars, string $fieldName, bool $required = true): string
    {
        $val = trim((string) ($value ?? ''));
        if ($required && $val === '') {
            throw new \InvalidArgumentException($fieldName . ' is required.');
        }
        if (mb_strlen($val) > $maxChars) {
            throw new \InvalidArgumentException($fieldName . ' exceeds maximum length (' . $maxChars . ').');
        }
        return $val;
    }

    /**
     * Normalizes and strictly validates a public YouTube URL.
     */
    public static function validateYoutubeUrl(string $rawUrl): string
    {
        $rawUrl = trim($rawUrl);
        if (strlen($rawUrl) > 300) {
            throw new \InvalidArgumentException('Invalid YouTube URL.');
        }
        $parts = parse_url($rawUrl);
        if (!is_array($parts) || ($parts['scheme'] ?? '') !== 'https') {
            throw new \InvalidArgumentException('YouTube URL must use https://.');
        }
        if (!empty($parts['user']) || !empty($parts['pass']) || !empty($parts['port'])) {
            throw new \InvalidArgumentException('Invalid YouTube URL credentials or port.');
        }
        $host = strtolower((string) ($parts['host'] ?? ''));
        $videoId = null;

        if ($host === 'youtu.be') {
            $path = trim((string) ($parts['path'] ?? ''), '/');
            if (preg_match('/^[A-Za-z0-9_-]{11}$/', $path) === 1) {
                $videoId = $path;
            }
        } elseif ($host === 'youtube.com' || $host === 'www.youtube.com' || $host === 'm.youtube.com') {
            $path = (string) ($parts['path'] ?? '');
            if ($path === '/watch') {
                parse_str((string) ($parts['query'] ?? ''), $qs);
                if (isset($qs['v']) && is_string($qs['v']) && preg_match('/^[A-Za-z0-9_-]{11}$/', $qs['v']) === 1) {
                    $videoId = $qs['v'];
                }
            } elseif (preg_match('#^/(?:embed|shorts)/([A-Za-z0-9_-]{11})$#', $path, $m) === 1) {
                $videoId = $m[1];
            }
        }

        if ($videoId === null) {
            throw new \InvalidArgumentException('Unsupported YouTube URL format.');
        }

        $canonical = 'https://www.youtube.com/watch?v=' . $videoId;
        if (preg_match('#^https://(www\.)?(youtube\.com/watch\?v=[A-Za-z0-9_-]{11}|youtu\.be/[A-Za-z0-9_-]{11})$#', $canonical) !== 1) {
            throw new \InvalidArgumentException('Invalid normalized YouTube URL.');
        }
        return $canonical;
    }

    /**
     * Strictly validates a public https:// web URL for Gemini url_context (anti-SSRF).
     */
    public static function validatePublicHttpsUrl(string $rawUrl): string
    {
        $rawUrl = trim($rawUrl);
        if ($rawUrl === '' || strlen($rawUrl) > 500) {
            throw new \InvalidArgumentException('Invalid source URL.');
        }
        $parts = parse_url($rawUrl);
        if (!is_array($parts) || strtolower((string) ($parts['scheme'] ?? '')) !== 'https') {
            throw new \InvalidArgumentException('Source URL must use https://.');
        }
        if (!empty($parts['user']) || !empty($parts['pass']) || !empty($parts['port'])) {
            throw new \InvalidArgumentException('Source URL must not contain credentials or custom ports.');
        }
        $host = strtolower((string) ($parts['host'] ?? ''));
        if ($host === '' || !str_contains($host, '.')) {
            throw new \InvalidArgumentException('Source URL must specify a public domain name.');
        }
        if (filter_var(trim($host, '[]'), FILTER_VALIDATE_IP) !== false) {
            throw new \InvalidArgumentException('Direct IP addresses are not allowed in source URLs.');
        }
        $blockedSuffixes = ['.local', '.internal', '.localhost', '.arpa', '.lan', '.home'];
        foreach ($blockedSuffixes as $suffix) {
            if ($host === ltrim($suffix, '.') || str_ends_with($host, $suffix)) {
                throw new \InvalidArgumentException('Private or internal hostnames are not allowed.');
            }
        }
        if (preg_match('/^[a-z0-9.-]+$/', $host) !== 1) {
            throw new \InvalidArgumentException('Invalid hostname characters.');
        }
        return $rawUrl;
    }

    /**
     * Validates an uploaded image or PDF using server-side magic bytes (finfo_file),
     * decompression bomb limits, and pure-PHP PDF page inspection.
     *
     * @param array<string, mixed> $fileEntry
     * @return array{mimeType: string, bytes: string, size: int, isPdf: bool, requiresFileSearch: bool, pageCount: ?int}
     */
    public static function validateUploadedFile(array $fileEntry): array
    {
        $error = (int) ($fileEntry['error'] ?? UPLOAD_ERR_NO_FILE);
        if ($error !== UPLOAD_ERR_OK) {
            throw new \InvalidArgumentException('File upload failed with error code ' . $error . '.');
        }
        $tmpPath = (string) ($fileEntry['tmp_name'] ?? '');
        if ($tmpPath === '' || !is_file($tmpPath)) {
            throw new \InvalidArgumentException('Uploaded temporary file is missing.');
        }

        $fileSearchEnabled = Env::bool('ENABLE_FILE_SEARCH', false);
        $maxBytes = $fileSearchEnabled ? 15728640 : Env::int('MAX_UPLOAD_BYTES', 4194304);
        $size = (int) filesize($tmpPath);
        if ($size <= 0 || $size > $maxBytes) {
            throw new \InvalidArgumentException('Uploaded file exceeds maximum allowed size.');
        }

        $finfo = new \finfo(FILEINFO_MIME_TYPE);
        $detectedMime = (string) $finfo->file($tmpPath);
        $allowedMimes = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
        if (!in_array($detectedMime, $allowedMimes, true)) {
            throw new \InvalidArgumentException('Unsupported file content type. Allowed: PNG, JPEG, WEBP, PDF.');
        }

        $bytes = file_get_contents($tmpPath);
        if (!is_string($bytes) || $bytes === '') {
            throw new \InvalidArgumentException('Unable to read uploaded file.');
        }

        if ($detectedMime !== 'application/pdf') {
            $info = @getimagesizefromstring($bytes);
            if (!is_array($info) || empty($info[0]) || empty($info[1])) {
                throw new \InvalidArgumentException('Invalid or corrupted image file.');
            }
            $pixels = (int) $info[0] * (int) $info[1];
            if ($pixels > self::MAX_IMAGE_PIXELS) {
                throw new \InvalidArgumentException('Image dimensions exceed 25 megapixels limit.');
            }
            return [
                'mimeType' => $detectedMime,
                'bytes' => $bytes,
                'size' => $size,
                'isPdf' => false,
                'requiresFileSearch' => false,
                'pageCount' => null,
            ];
        }

        // Pure-PHP PDF verification
        if (!str_starts_with($bytes, '%PDF-')) {
            throw new \InvalidArgumentException('Invalid PDF header signature.');
        }

        $maxInlinePdfBytes = Env::int('MAX_INLINE_PDF_BYTES', 1572864);
        $maxUploadBytes = Env::int('MAX_UPLOAD_BYTES', 4194304);
        $pageCount = self::estimatePdfPageCount($bytes);

        if ($pageCount !== null && $pageCount > 5) {
            if ($fileSearchEnabled) {
                return [
                    'mimeType' => $detectedMime,
                    'bytes' => $bytes,
                    'size' => $size,
                    'isPdf' => true,
                    'requiresFileSearch' => true,
                    'pageCount' => $pageCount,
                ];
            }
            throw new \InvalidArgumentException('PDF exceeds the 5-page limit for inline analysis.');
        }

        // If page count is indeterminate (e.g. compressed ObjStm PDF 1.5+), enforce 1.5 MB inline cap
        if ($pageCount === null && $size > $maxInlinePdfBytes) {
            if ($fileSearchEnabled) {
                return [
                    'mimeType' => $detectedMime,
                    'bytes' => $bytes,
                    'size' => $size,
                    'isPdf' => true,
                    'requiresFileSearch' => true,
                    'pageCount' => null,
                ];
            }
            throw new \InvalidArgumentException('Compressed PDF page count could not be verified under the 1.5 MB inline limit.');
        }

        if ($size > $maxUploadBytes) {
            if ($fileSearchEnabled) {
                return [
                    'mimeType' => $detectedMime,
                    'bytes' => $bytes,
                    'size' => $size,
                    'isPdf' => true,
                    'requiresFileSearch' => true,
                    'pageCount' => $pageCount,
                ];
            }
            throw new \InvalidArgumentException('PDF exceeds 4 MB upload limit.');
        }

        return [
            'mimeType' => $detectedMime,
            'bytes' => $bytes,
            'size' => $size,
            'isPdf' => true,
            'requiresFileSearch' => false,
            'pageCount' => $pageCount,
        ];
    }

    /**
     * Pure-PHP heuristic inspection of PDF page count. Returns null if compressed ObjStm prevents reliable counting.
     */
    public static function estimatePdfPageCount(string $pdfBytes): ?int
    {
        if (str_contains($pdfBytes, '/ObjStm') && !preg_match('/\/Type\s*\/Pages\b/s', $pdfBytes)) {
            return null;
        }
        if (preg_match_all('/\/Type\s*\/Pages\b.*?\/Count\s+(\d+)/s', $pdfBytes, $matches) > 0) {
            $counts = array_map('intval', $matches[1]);
            $max = max($counts);
            if ($max > 0) {
                return $max;
            }
        }
        $leafCount = preg_match_all('/\/Type\s*\/Page\b(?!s)/s', $pdfBytes);
        if ($leafCount > 0) {
            return (int) $leafCount;
        }
        return null;
    }
}
