<?php

declare(strict_types=1);

namespace App\Controller;

use App\Config\Env;
use App\Database\Connection;
use App\Gemini\SchemaDefinitions;
use App\Http\Request;
use App\Http\Response;
use App\Security\AuthService;
use App\Security\InputValidator;
use App\Support\MetricsRecorder;
use App\Support\TopicCanonicalizer;
use App\Validation\SchemaValidator;

final class ShareController
{
    private const SHARE_TTL_HOURS = 720;

    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function create(Request $request, array $tenant, array $params): never
    {
        $id = $params['id'] ?? '';
        $row = RoadmapController::findOwnedRoadmap($id, $tenant);
        if ($row === null) {
            Response::error('NOT_FOUND', 'Roadmap not found.', 404);
        }

        $shareToken = !empty($row['share_token'])
            ? (string) $row['share_token']
            : bin2hex(random_bytes(16)); // 128-bit CSPRNG token

        $pdo = Connection::get();
        $stmt = $pdo->prepare(
            'UPDATE roadmaps
             SET share_token = ?, is_public_share = 1, updated_at = CURRENT_TIMESTAMP
             WHERE id = ?'
        );
        $stmt->execute([$shareToken, $id]);

        $body = $request->json();
        self::persistShareContext($shareToken, $row, $body);

        Response::json([
            'shareToken' => $shareToken,
            'shareUrl' => Env::appUrl() . '/share/' . $shareToken,
        ]);
    }

    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function getPublic(Request $request, array $tenant, array $params): never
    {
        $token = $params['shareToken'] ?? '';
        if (preg_match('/^[a-f0-9]{16,32}$/i', $token) !== 1) {
            Response::error('NOT_FOUND', 'Shared roadmap not found.', 404);
        }

        $payload = self::buildPublicSharePayload($token);
        if ($payload === null) {
            Response::error('NOT_FOUND', 'Shared roadmap not found.', 404);
        }

        Response::json($payload);
    }

    /**
     * @return array<string, mixed>|null
     */
    public static function buildPublicSharePayload(string $token): ?array
    {
        $pdo = Connection::get();
        $stmt = $pdo->prepare(
            'SELECT title, topic, language, level, depth_mode, progress_pct, graph_json
             FROM roadmaps
             WHERE share_token = ? AND is_public_share = 1
             LIMIT 1'
        );
        $stmt->execute([$token]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            return null;
        }

        $graph = json_decode((string) $row['graph_json'], true);
        if (!is_array($graph)) {
            $graph = ['modules' => []];
        }

        $meta = MetricsRecorder::getCachedContent(self::shareMetaCacheKey($token));
        $metaContent = is_array($meta['content'] ?? null) ? $meta['content'] : [];
        $groundingEnabled = array_key_exists('groundingEnabled', $metaContent)
            ? (bool) $metaContent['groundingEnabled']
            : true;
        $codeVerificationEnabled = array_key_exists('codeVerificationEnabled', $metaContent)
            ? (bool) $metaContent['codeVerificationEnabled']
            : false;
        $youtubeUrl = isset($metaContent['youtubeUrl']) && is_string($metaContent['youtubeUrl']) && $metaContent['youtubeUrl'] !== ''
            ? $metaContent['youtubeUrl']
            : null;
        $videoTimestamps = is_array($metaContent['videoTimestamps'] ?? null)
            ? $metaContent['videoTimestamps']
            : [];

        $modulesSummary = [];
        $cachedModules = [];
        foreach ($graph['modules'] ?? [] as $m) {
            if (!is_array($m)) {
                continue;
            }
            $modId = (string) ($m['id'] ?? '');
            $isRem = (bool) ($m['isRemediation'] ?? false);
            $modulesSummary[] = [
                'id' => $modId,
                'title' => (string) ($m['title'] ?? ''),
                'objective' => (string) ($m['objective'] ?? ''),
                'status' => (string) ($m['status'] ?? 'locked'),
                'isRemediation' => $isRem,
            ];

            if (!$isRem && $modId !== '') {
                $cached = self::findCachedModuleForShare(
                    $token,
                    $row,
                    $m,
                    $groundingEnabled,
                    $codeVerificationEnabled,
                    $youtubeUrl
                );
                if ($cached !== null) {
                    $cachedModules[$modId] = ModuleController::formatResponse(
                        $cached['content'],
                        $cached['sources'],
                        true,
                        'cache',
                        [],
                        0,
                        $youtubeUrl,
                        []
                    );
                }
            }
        }

        return [
            'title' => (string) $row['title'],
            'topic' => (string) $row['topic'],
            'language' => (string) $row['language'],
            'level' => (string) $row['level'],
            'depthMode' => (string) $row['depth_mode'],
            'progressPct' => (int) $row['progress_pct'],
            'groundingEnabled' => $groundingEnabled,
            'codeVerificationEnabled' => $codeVerificationEnabled,
            'youtubeUrl' => $youtubeUrl,
            'videoTimestamps' => $videoTimestamps,
            'graph' => $graph,
            'modulesSummary' => $modulesSummary,
            'cachedModules' => $cachedModules !== [] ? $cachedModules : new \stdClass(),
        ];
    }

    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function cloneToSession(Request $request, array $tenant, array $params): never
    {
        $token = $params['shareToken'] ?? '';
        if (preg_match('/^[a-f0-9]{16,32}$/i', $token) !== 1) {
            Response::error('NOT_FOUND', 'Shared roadmap not found.', 404);
        }

        $userId = $tenant['userId'];
        $guestId = $tenant['guestSessionId'];
        if ($userId === null && $guestId === null) {
            Response::error('UNAUTHORIZED', 'Guest session or user login required to clone a roadmap.', 401);
        }

        $pdo = Connection::get();
        $stmt = $pdo->prepare(
            'SELECT topic, topic_normalized, language, level, depth_mode, title, graph_json
             FROM roadmaps
             WHERE share_token = ? AND is_public_share = 1
             LIMIT 1'
        );
        $stmt->execute([$token]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            Response::error('NOT_FOUND', 'Shared roadmap not found.', 404);
        }

        if ($userId !== null) {
            $dupStmt = $pdo->prepare(
                'SELECT id, title
                 FROM roadmaps
                 WHERE user_id = ? AND topic_normalized = ? AND language = ? AND level = ? AND depth_mode = ?
                 ORDER BY progress_pct DESC, updated_at DESC, id DESC
                 LIMIT 20'
            );
            $dupStmt->execute([
                $userId,
                (string) $row['topic_normalized'],
                (string) $row['language'],
                (string) $row['level'],
                (string) $row['depth_mode'],
            ]);
        } else {
            $dupStmt = $pdo->prepare(
                'SELECT id, title
                 FROM roadmaps
                 WHERE guest_session_id = ? AND user_id IS NULL AND topic_normalized = ? AND language = ? AND level = ? AND depth_mode = ?
                 ORDER BY progress_pct DESC, updated_at DESC, id DESC
                 LIMIT 20'
            );
            $dupStmt->execute([
                $guestId,
                (string) $row['topic_normalized'],
                (string) $row['language'],
                (string) $row['level'],
                (string) $row['depth_mode'],
            ]);
        }

        $targetTitleLower = mb_strtolower(trim((string) $row['title']), 'UTF-8');
        $existingRows = $dupStmt->fetchAll();
        if (is_array($existingRows)) {
            foreach ($existingRows as $ex) {
                if (mb_strtolower(trim((string) ($ex['title'] ?? '')), 'UTF-8') === $targetTitleLower) {
                    $touch = $pdo->prepare('UPDATE roadmaps SET updated_at = CURRENT_TIMESTAMP WHERE id = ?');
                    $touch->execute([(string) $ex['id']]);
                    Response::json([
                        'roadmapId' => (string) $ex['id'],
                        'title' => (string) $ex['title'],
                    ], 201);
                }
            }
        }

        $newId = AuthService::uuidV4();
        $ins = $pdo->prepare(
            'INSERT INTO roadmaps
             (id, user_id, guest_session_id, share_token, is_public_share, topic, topic_normalized, language, level, depth_mode, title, graph_json, progress_pct, created_at, updated_at)
             VALUES (?, ?, ?, NULL, 0, ?, ?, ?, ?, ?, ?, ?, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)'
        );
        $ins->execute([
            $newId,
            $userId,
            $guestId,
            (string) $row['topic'],
            (string) $row['topic_normalized'],
            (string) $row['language'],
            (string) $row['level'],
            (string) $row['depth_mode'],
            (string) $row['title'],
            (string) $row['graph_json'],
        ]);

        Response::json([
            'roadmapId' => $newId,
            'title' => (string) $row['title'],
        ], 201);
    }

    private static function shareMetaCacheKey(string $shareToken): string
    {
        return hash('sha256', 'share_meta|' . $shareToken);
    }

    private static function shareModuleCacheKey(string $shareToken, string $moduleId): string
    {
        return hash('sha256', 'share_module|' . $shareToken . '|' . $moduleId);
    }

    /**
     * @param array<string, mixed> $row
     * @param array<string, mixed> $body
     */
    public static function persistShareContext(string $shareToken, array $row, array $body): void
    {
        $topic = (string) ($row['topic'] ?? '');
        $topicNorm = TopicCanonicalizer::normalize($topic);
        $language = (string) ($row['language'] ?? 'en');

        $hasMeta = array_key_exists('groundingEnabled', $body)
            || array_key_exists('codeVerificationEnabled', $body)
            || !empty($body['youtubeUrl'])
            || !empty($body['videoTimestamps']);

        if ($hasMeta) {
            $youtubeUrl = null;
            if (!empty($body['youtubeUrl'])) {
                $youtubeUrl = InputValidator::validateYoutubeUrl((string) $body['youtubeUrl']);
            }
            $videoTimestamps = [];
            if (is_array($body['videoTimestamps'] ?? null)) {
                foreach (array_slice($body['videoTimestamps'], 0, 30) as $ts) {
                    if (!is_array($ts)) {
                        continue;
                    }
                    $sec = $ts['timeSec'] ?? null;
                    $lbl = trim((string) ($ts['label'] ?? ''));
                    if (is_int($sec) && $sec >= 0 && $lbl !== '') {
                        $videoTimestamps[] = [
                            'timeSec' => $sec,
                            'label' => mb_substr($lbl, 0, 120),
                        ];
                    }
                }
            }

            MetricsRecorder::putCachedContent(
                self::shareMetaCacheKey($shareToken),
                'share_meta',
                $topicNorm,
                null,
                $language,
                [
                    'groundingEnabled' => filter_var($body['groundingEnabled'] ?? true, FILTER_VALIDATE_BOOLEAN),
                    'codeVerificationEnabled' => filter_var($body['codeVerificationEnabled'] ?? false, FILTER_VALIDATE_BOOLEAN),
                    'youtubeUrl' => $youtubeUrl,
                    'videoTimestamps' => $videoTimestamps,
                ],
                [],
                false,
                self::SHARE_TTL_HOURS
            );
        }

        $modulesInput = $body['modules'] ?? null;
        if (!is_array($modulesInput) || $modulesInput === []) {
            return;
        }

        $graph = json_decode((string) ($row['graph_json'] ?? ''), true);
        $validModuleTitles = [];
        if (is_array($graph)) {
            foreach ($graph['modules'] ?? [] as $m) {
                if (is_array($m) && !empty($m['id']) && !($m['isRemediation'] ?? false)) {
                    $validModuleTitles[(string) $m['id']] = (string) ($m['title'] ?? $m['id']);
                }
            }
        }

        $moduleSchema = SchemaDefinitions::module();
        foreach (array_slice($modulesInput, 0, 25, true) as $modId => $modPayload) {
            if (!is_string($modId) || preg_match('/^[A-Za-z0-9_-]{1,64}$/', $modId) !== 1) {
                continue;
            }
            if (!isset($validModuleTitles[$modId]) || !is_array($modPayload)) {
                continue;
            }
            if (SchemaValidator::validate($modPayload, $moduleSchema) !== []) {
                continue;
            }
            if (SchemaValidator::validateDiagramSemantics($modPayload['diagram'] ?? [], false) !== []) {
                continue;
            }
            if (SchemaValidator::validateQuizSemantics($modPayload['quiz'] ?? [], 3, 4) !== []) {
                continue;
            }

            $cleanContent = [
                'summary' => (string) $modPayload['summary'],
                'explanationSteps' => $modPayload['explanationSteps'],
                'analogy' => (string) $modPayload['analogy'],
                'keyTakeaways' => $modPayload['keyTakeaways'],
                'diagram' => $modPayload['diagram'],
                'quiz' => $modPayload['quiz'],
            ];
            if (isset($modPayload['videoJumpSec']) && is_int($modPayload['videoJumpSec']) && $modPayload['videoJumpSec'] >= 0) {
                $cleanContent['videoJumpSec'] = $modPayload['videoJumpSec'];
            }

            $cleanSources = [];
            if (is_array($modPayload['sources'] ?? null)) {
                foreach (array_slice($modPayload['sources'], 0, 15) as $src) {
                    if (!is_array($src)) {
                        continue;
                    }
                    $url = trim((string) ($src['url'] ?? ''));
                    if ($url !== '' && str_starts_with($url, 'https://') && mb_strlen($url) <= 500 && filter_var($url, FILTER_VALIDATE_URL) !== false) {
                        $title = trim((string) ($src['title'] ?? $url));
                        $cleanSources[] = [
                            'title' => mb_substr($title !== '' ? $title : $url, 0, 255),
                            'url' => $url,
                        ];
                    }
                }
            }

            MetricsRecorder::putCachedContent(
                self::shareModuleCacheKey($shareToken, $modId),
                'share_module',
                $topicNorm,
                $validModuleTitles[$modId],
                $language,
                $cleanContent,
                $cleanSources,
                false,
                self::SHARE_TTL_HOURS
            );
        }
    }

    /**
     * @param array<string, mixed> $row
     * @param array<string, mixed> $mod
     * @return array{content: array<string, mixed>, sources: array<int, array{title: string, url: string}>, isDemoSeed: bool}|null
     */
    private static function findCachedModuleForShare(
        string $shareToken,
        array $row,
        array $mod,
        bool $groundingEnabled,
        bool $codeVerificationEnabled,
        ?string $youtubeUrl
    ): ?array {
        $modId = (string) ($mod['id'] ?? '');
        $modTitle = (string) ($mod['title'] ?? '');
        $topic = (string) ($row['topic'] ?? '');
        $language = (string) ($row['language'] ?? 'en');
        $level = (string) ($row['level'] ?? 'beginner');

        $shareHit = MetricsRecorder::getCachedContent(self::shareModuleCacheKey($shareToken, $modId));
        if ($shareHit !== null) {
            return $shareHit;
        }

        $variants = [
            [$groundingEnabled, $codeVerificationEnabled, $youtubeUrl],
            [true, false, null],
            [false, false, null],
            [true, true, null],
            [false, true, null],
        ];
        $checkedKeys = [];
        foreach ($variants as [$g, $c, $yt]) {
            $key = TopicCanonicalizer::buildCacheKey(
                'module',
                $topic,
                $modId . '_' . $modTitle,
                'standard',
                $level,
                [],
                $language,
                $g,
                $c,
                $yt
            );
            if (!isset($checkedKeys[$key])) {
                $checkedKeys[$key] = true;
                $hit = MetricsRecorder::getCachedContent($key);
                if ($hit !== null) {
                    return $hit;
                }
            }

            if ($modId === 'mod_1') {
                $altKey = TopicCanonicalizer::buildCacheKey(
                    'module',
                    $topic,
                    'mod_1',
                    'standard',
                    $level,
                    [],
                    $language,
                    $g,
                    $c,
                    null
                );
                if (!isset($checkedKeys[$altKey])) {
                    $checkedKeys[$altKey] = true;
                    $altHit = MetricsRecorder::getCachedContent($altKey);
                    if ($altHit !== null) {
                        return $altHit;
                    }
                }
            }
        }

        if ($modTitle !== '') {
            $pdo = Connection::get();
            $stmt = $pdo->prepare(
                'SELECT content_json, sources_json, is_demo_seed
                 FROM module_contents
                 WHERE endpoint = ?
                   AND topic_normalized = ?
                   AND language = ?
                   AND module_title = ?
                   AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)
                 ORDER BY created_at DESC
                 LIMIT 1'
            );
            $stmt->execute([
                'module',
                TopicCanonicalizer::normalize($topic),
                $language,
                $modTitle,
            ]);
            $cachedRow = $stmt->fetch();
            if (is_array($cachedRow)) {
                $content = json_decode((string) $cachedRow['content_json'], true);
                if (is_array($content)) {
                    $sources = [];
                    if (isset($cachedRow['sources_json']) && is_string($cachedRow['sources_json']) && $cachedRow['sources_json'] !== '') {
                        $dec = json_decode($cachedRow['sources_json'], true);
                        if (is_array($dec)) {
                            $sources = $dec;
                        }
                    }
                    return [
                        'content' => $content,
                        'sources' => $sources,
                        'isDemoSeed' => ((int) ($cachedRow['is_demo_seed'] ?? 0)) === 1,
                    ];
                }
            }
        }

        return null;
    }
}
