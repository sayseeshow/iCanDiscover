<?php

declare(strict_types=1);

namespace App\Controller;

use App\Config\Env;
use App\Database\Connection;
use App\Gemini\GeminiClient;
use App\Gemini\GeminiRateLimitException;
use App\Gemini\GeminiSafetyException;
use App\Gemini\PromptBuilder;
use App\Gemini\SchemaDefinitions;
use App\Http\RateLimiter;
use App\Http\Request;
use App\Http\Response;
use App\Security\AuthService;
use App\Security\InputValidator;
use App\Security\PromptGuard;
use App\Support\MetricsRecorder;
use App\Support\TopicCanonicalizer;
use App\Validation\SchemaValidator;

final class RoadmapController
{
    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function create(Request $request, array $tenant, array $params): never
    {
        $startedAt = microtime(true);
        $body = $request->json();

        $topic = InputValidator::validateTopic((string) ($body['topic'] ?? ''));
        $answers = InputValidator::validateAnswers($body['answers'] ?? []);
        $language = InputValidator::validateLanguage(isset($body['language']) ? (string) $body['language'] : null, 'en');
        $depthMode = InputValidator::validateDepthMode(isset($body['depthMode']) ? (string) $body['depthMode'] : null);
        $level = InputValidator::validateLevel(isset($body['level']) ? (string) $body['level'] : null);
        $groundingEnabled = filter_var($body['groundingEnabled'] ?? true, FILTER_VALIDATE_BOOLEAN);
        $forceLive = filter_var($body['forceLive'] ?? false, FILTER_VALIDATE_BOOLEAN);

        $materialContext = null;
        if (isset($body['materialContext']) && is_string($body['materialContext']) && trim($body['materialContext']) !== '') {
            $materialContext = trim($body['materialContext']);
            $sig = is_string($body['materialContextSig'] ?? null) ? trim($body['materialContextSig']) : '';
            if (!PromptGuard::verifyMaterialContext($materialContext, $sig)) {
                Response::error('UNAUTHORIZED', 'Invalid or tampered material context signature.', 403);
            }
        }

        if ($forceLive) {
            RateLimiter::checkForceLive($tenant['tenantKey'], $request->clientIp());
        }

        $wantsSse = $request->wantsSse();
        if ($wantsSse) {
            Response::startSse();
            Response::sseEvent('status', ['phase' => 'scoping_applied', 'message' => 'Building Skill Graph...']);
        }

        $cacheKey = $materialContext === null
            ? TopicCanonicalizer::buildCacheKey(
                'roadmap',
                $topic,
                '',
                $depthMode,
                $level,
                $answers,
                $language,
                $groundingEnabled,
                false,
                null
            )
            : null;

        try {
            if ($materialContext === null && !$forceLive && $answers === []) {
                $existing = self::findReusableRoadmap($tenant, $topic, $language, $level, $depthMode);
                if ($existing !== null) {
                    $graph = json_decode((string) ($existing['graph_json'] ?? ''), true);
                    if (is_array($graph) && is_array($graph['modules'] ?? null) && $graph['modules'] !== []) {
                        $pdo = Connection::get();
                        $touch = $pdo->prepare('UPDATE roadmaps SET updated_at = CURRENT_TIMESTAMP WHERE id = ?');
                        $touch->execute([(string) $existing['id']]);

                        $latencyMs = (int) round((microtime(true) - $startedAt) * 1000);
                        MetricsRecorder::record('roadmap', 'history', true, $latencyMs);

                        $payload = [
                            'roadmapId' => (string) $existing['id'],
                            'cacheHit' => true,
                            'modelUsed' => 'history',
                            'latencyMs' => $latencyMs,
                            'title' => (string) ($graph['title'] ?? $existing['title']),
                            'estimatedTotalMinutes' => (int) ($graph['estimatedTotalMinutes'] ?? 30),
                            'modules' => $graph['modules'],
                            'progressPct' => (int) ($existing['progress_pct'] ?? 0),
                            'quizState' => is_array($graph['quizState'] ?? null) ? $graph['quizState'] : new \stdClass(),
                        ];
                        if ($wantsSse) {
                            Response::sseEvent('complete', $payload);
                            exit;
                        }
                        Response::json($payload);
                    }
                }
            }

            if ($cacheKey !== null && !$forceLive) {
                $cached = MetricsRecorder::getCachedContent($cacheKey);
                if ($cached !== null) {
                    $latencyMs = (int) round((microtime(true) - $startedAt) * 1000);
                    $roadmapId = self::persistRoadmap(
                        $tenant,
                        $topic,
                        $language,
                        $level,
                        $depthMode,
                        $cached['content']
                    );
                    MetricsRecorder::record('roadmap', 'cache', true, $latencyMs);

                    $payload = self::formatRoadmapResponse($roadmapId, $cached['content'], true, 'cache', $latencyMs, []);
                    if ($wantsSse) {
                        Response::sseEvent('complete', $payload);
                        exit;
                    }
                    Response::json($payload);
                }
            }

            // Live generation path
            RateLimiter::checkGeminiGeneration($tenant['tenantKey'], $request->clientIp());

            $result = Connection::withSingleFlightLock($cacheKey ?? ('roadmap_' . bin2hex(random_bytes(8))), static function () use (
                $topic,
                $answers,
                $language,
                $depthMode,
                $level,
                $materialContext,
                $cacheKey,
                $wantsSse,
                $forceLive
            ): array {
                if (!$forceLive && $cacheKey !== null) {
                    $again = MetricsRecorder::getCachedContent($cacheKey);
                    if ($again !== null) {
                        return [
                            'data' => $again['content'],
                            'modelUsed' => 'cache',
                            'usage' => [],
                            'cacheHit' => true,
                        ];
                    }
                }

                $promptText = PromptBuilder::buildRoadmapPrompt($topic, $answers, $language, $depthMode, $materialContext);
                $model = GeminiClient::primaryModel();
                $thinkingLevel = strtoupper((string) Env::get('GEMINI_THINKING_LEVEL', 'HIGH'));

                $onChunk = $wantsSse
                    ? static function (string $delta): void {
                        Response::sseEvent('chunk', ['delta' => $delta]);
                    }
                    : null;

                $res = GeminiClient::streamStructuredRoadmap(
                    $model,
                    PromptBuilder::roadmapSystemInstruction(),
                    [['text' => $promptText]],
                    SchemaDefinitions::roadmap(),
                    1200,
                    $thinkingLevel,
                    $onChunk
                );

                if ($cacheKey !== null) {
                    MetricsRecorder::putCachedContent(
                        $cacheKey,
                        'roadmap',
                        TopicCanonicalizer::normalize($topic),
                        null,
                        $language,
                        $res['data'],
                        [],
                        false
                    );
                }

                return [
                    'data' => $res['data'],
                    'modelUsed' => $res['modelUsed'],
                    'usage' => $res['usage'],
                    'cacheHit' => false,
                ];
            });

            $latencyMs = (int) round((microtime(true) - $startedAt) * 1000);
            $roadmapId = self::persistRoadmap(
                $tenant,
                $topic,
                $language,
                $level,
                $depthMode,
                $result['data']
            );
            MetricsRecorder::record('roadmap', $result['modelUsed'], $result['cacheHit'], $latencyMs, $result['usage']);

            $payload = self::formatRoadmapResponse(
                $roadmapId,
                $result['data'],
                $result['cacheHit'],
                $result['modelUsed'],
                $latencyMs,
                $result['usage']
            );

            if ($wantsSse) {
                Response::sseEvent('complete', $payload);
                exit;
            }
            Response::json($payload);
        } catch (GeminiSafetyException $e) {
            if ($wantsSse) {
                Response::sseEvent('error', ['error' => ['code' => 'SAFETY_BLOCK', 'message' => 'This content cannot be generated under safety policies.']]);
                exit;
            }
            throw $e;
        } catch (GeminiRateLimitException $e) {
            if ($wantsSse) {
                Response::sseEvent('error', ['error' => ['code' => 'RATE_LIMITED', 'message' => 'AI service quota temporarily reached. Try a demo or retry shortly.', 'retryAfterSeconds' => 30]]);
                exit;
            }
            throw $e;
        } catch (\Throwable $e) {
            if ($wantsSse) {
                Response::sseEvent('error', ['error' => ['code' => 'UPSTREAM_GEMINI_ERROR', 'message' => 'Failed to generate Skill Graph. Please try again.']]);
                exit;
            }
            throw $e;
        }
    }

    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function getOne(Request $request, array $tenant, array $params): never
    {
        $id = $params['id'] ?? '';
        $row = self::findOwnedRoadmap($id, $tenant);
        if ($row === null) {
            Response::error('NOT_FOUND', 'Roadmap not found.', 404);
        }

        $graph = json_decode((string) $row['graph_json'], true);
        if (!is_array($graph)) {
            $graph = ['modules' => []];
        }

        Response::json([
            'id' => (string) $row['id'],
            'topic' => (string) $row['topic'],
            'title' => (string) $row['title'],
            'language' => (string) $row['language'],
            'level' => (string) $row['level'],
            'depthMode' => (string) $row['depth_mode'],
            'progressPct' => (int) $row['progress_pct'],
            'graph' => $graph,
            'updatedAt' => (string) $row['updated_at'],
        ]);
    }

    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function saveQuiz(Request $request, array $tenant, array $params): never
    {
        $id = $params['id'] ?? '';
        $row = self::findOwnedRoadmap($id, $tenant);
        if ($row === null) {
            Response::error('NOT_FOUND', 'Roadmap not found.', 404);
        }

        $body = $request->json();
        $moduleId = InputValidator::validateBoundedText($body['moduleId'] ?? '', 64, 'moduleId');
        $scorePct = max(0, min(100, (int) ($body['scorePct'] ?? 0)));
        $answers = is_array($body['answers'] ?? null) ? $body['answers'] : [];
        $failedConcepts = is_array($body['failedConcepts'] ?? null) ? $body['failedConcepts'] : [];
        $remediationTriggered = filter_var($body['remediationTriggered'] ?? false, FILTER_VALIDATE_BOOLEAN);
        $updatedGraph = $body['updatedGraphJson'] ?? null;
        if (!is_array($updatedGraph)) {
            Response::error('INVALID_INPUT', 'updatedGraphJson must be an object.', 400);
        }
        $progressPct = max(0, min(100, (int) ($body['progressPct'] ?? 0)));

        $attemptId = AuthService::uuidV4();
        $pdo = Connection::get();
        $pdo->beginTransaction();
        try {
            $ins = $pdo->prepare(
                'INSERT INTO quiz_attempts
                 (id, roadmap_id, module_id, score_pct, answers_json, failed_concepts_json, remediation_triggered, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)'
            );
            $ins->execute([
                $attemptId,
                $id,
                $moduleId,
                $scorePct,
                json_encode($answers, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                json_encode(array_values($failedConcepts), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                $remediationTriggered ? 1 : 0,
            ]);

            $upd = $pdo->prepare(
                'UPDATE roadmaps
                 SET graph_json = ?, progress_pct = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ?'
            );
            $upd->execute([
                json_encode($updatedGraph, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                $progressPct,
                $id,
            ]);

            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        Response::json([
            'saved' => true,
            'attemptId' => $attemptId,
            'progressPct' => $progressPct,
        ]);
    }

    /**
     * @param array<string, mixed> $tenant
     * @return array<string, mixed>|null
     */
    public static function findOwnedRoadmap(string $id, array $tenant): ?array
    {
        if (preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i', $id) !== 1) {
            return null;
        }
        $pdo = Connection::get();
        $userId = $tenant['userId'];
        $guestId = $tenant['guestSessionId'];

        if ($userId !== null) {
            $stmt = $pdo->prepare('SELECT * FROM roadmaps WHERE id = ? AND user_id = ? LIMIT 1');
            $stmt->execute([$id, $userId]);
        } elseif ($guestId !== null) {
            $stmt = $pdo->prepare('SELECT * FROM roadmaps WHERE id = ? AND guest_session_id = ? AND user_id IS NULL LIMIT 1');
            $stmt->execute([$id, $guestId]);
        } else {
            return null;
        }

        $row = $stmt->fetch();
        return is_array($row) ? $row : null;
    }

    /**
     * @param array<string, mixed> $tenant
     * @param array<string, mixed> $roadmapData
     */
    public static function persistRoadmap(
        array $tenant,
        string $topic,
        string $language,
        string $level,
        string $depthMode,
        array $roadmapData
    ): string {
        $roadmapId = AuthService::uuidV4();
        $modules = [];
        foreach ($roadmapData['modules'] ?? [] as $mod) {
            if (!is_array($mod)) {
                continue;
            }
            $deps = is_array($mod['dependsOn'] ?? null) ? $mod['dependsOn'] : [];
            $modules[] = [
                'id' => (string) ($mod['id'] ?? ''),
                'title' => (string) ($mod['title'] ?? ''),
                'objective' => (string) ($mod['objective'] ?? ''),
                'estimatedMinutes' => (int) ($mod['estimatedMinutes'] ?? 10),
                'dependsOn' => $deps,
                'keyConcepts' => is_array($mod['keyConcepts'] ?? null) ? $mod['keyConcepts'] : [],
                'status' => $deps === [] ? 'available' : 'locked',
                'scorePct' => null,
                'isRemediation' => false,
                'parentModuleId' => null,
                'remediationData' => null,
            ];
        }

        $title = (string) ($roadmapData['title'] ?? $topic);
        $topicNorm = mb_substr(TopicCanonicalizer::normalize($topic), 0, 255);
        $langNorm = substr($language, 0, 10);
        $levelNorm = substr($level, 0, 32);
        $titleNorm = mb_substr($title, 0, 255);
        $graphJson = [
            'title' => $title,
            'estimatedTotalMinutes' => (int) ($roadmapData['estimatedTotalMinutes'] ?? 30),
            'modules' => $modules,
            'quizState' => new \stdClass(),
        ];
        $encodedGraph = json_encode($graphJson, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        $pdo = Connection::get();
        $userId = $tenant['userId'] ?? null;
        $guestId = $tenant['guestSessionId'] ?? null;

        // Reuse an untouched 0%-progress unshared roadmap with the same canonical identity instead of creating duplicates
        if ($userId !== null || $guestId !== null) {
            if ($userId !== null) {
                $findStmt = $pdo->prepare(
                    'SELECT id, title, progress_pct, is_public_share
                     FROM roadmaps
                     WHERE user_id = ? AND topic_normalized = ? AND language = ? AND level = ? AND depth_mode = ?
                     ORDER BY updated_at DESC, id DESC
                     LIMIT 20'
                );
                $findStmt->execute([$userId, $topicNorm, $langNorm, $levelNorm, $depthMode]);
            } else {
                $findStmt = $pdo->prepare(
                    'SELECT id, title, progress_pct, is_public_share
                     FROM roadmaps
                     WHERE guest_session_id = ? AND user_id IS NULL AND topic_normalized = ? AND language = ? AND level = ? AND depth_mode = ?
                     ORDER BY updated_at DESC, id DESC
                     LIMIT 20'
                );
                $findStmt->execute([$guestId, $topicNorm, $langNorm, $levelNorm, $depthMode]);
            }
            $candidates = $findStmt->fetchAll();
            $targetTitleLower = mb_strtolower(trim($titleNorm), 'UTF-8');
            if (is_array($candidates)) {
                foreach ($candidates as $cand) {
                    if (
                        (int) ($cand['progress_pct'] ?? 0) === 0
                        && (int) ($cand['is_public_share'] ?? 0) === 0
                        && mb_strtolower(trim((string) ($cand['title'] ?? '')), 'UTF-8') === $targetTitleLower
                    ) {
                        $qaStmt = $pdo->prepare('SELECT 1 FROM quiz_attempts WHERE roadmap_id = ? LIMIT 1');
                        $qaStmt->execute([(string) $cand['id']]);
                        if ($qaStmt->fetchColumn() === false) {
                            $updStmt = $pdo->prepare(
                                'UPDATE roadmaps
                                 SET topic = ?, title = ?, graph_json = ?, updated_at = CURRENT_TIMESTAMP
                                 WHERE id = ?'
                            );
                            $updStmt->execute([
                                mb_substr($topic, 0, 500),
                                $titleNorm,
                                $encodedGraph,
                                (string) $cand['id'],
                            ]);
                            return (string) $cand['id'];
                        }
                    }
                }
            }
        }

        $roadmapId = AuthService::uuidV4();
        $stmt = $pdo->prepare(
            'INSERT INTO roadmaps
             (id, user_id, guest_session_id, share_token, is_public_share, topic, topic_normalized, language, level, depth_mode, title, graph_json, progress_pct, created_at, updated_at)
             VALUES (?, ?, ?, NULL, 0, ?, ?, ?, ?, ?, ?, ?, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)'
        );
        $stmt->execute([
            $roadmapId,
            $userId,
            $guestId,
            mb_substr($topic, 0, 500),
            $topicNorm,
            $langNorm,
            $levelNorm,
            $depthMode,
            $titleNorm,
            $encodedGraph,
        ]);

        return $roadmapId;
    }

    /**
     * @param array<string, mixed> $tenant
     * @return array<string, mixed>|null
     */
    private static function findReusableRoadmap(
        array $tenant,
        string $topic,
        string $language,
        string $level,
        string $depthMode
    ): ?array {
        $userId = $tenant['userId'] ?? null;
        $guestId = $tenant['guestSessionId'] ?? null;
        if ($userId === null && $guestId === null) {
            return null;
        }

        $pdo = Connection::get();
        $topicNorm = mb_substr(TopicCanonicalizer::normalize($topic), 0, 255);
        $langNorm = substr($language, 0, 10);
        $levelNorm = substr($level, 0, 32);

        if ($userId !== null) {
            $stmt = $pdo->prepare(
                'SELECT *
                 FROM roadmaps
                 WHERE user_id = ? AND topic_normalized = ? AND language = ? AND level = ? AND depth_mode = ?
                 ORDER BY progress_pct DESC, is_public_share DESC, updated_at DESC, id DESC
                 LIMIT 1'
            );
            $stmt->execute([$userId, $topicNorm, $langNorm, $levelNorm, $depthMode]);
        } else {
            $stmt = $pdo->prepare(
                'SELECT *
                 FROM roadmaps
                 WHERE guest_session_id = ? AND user_id IS NULL AND topic_normalized = ? AND language = ? AND level = ? AND depth_mode = ?
                 ORDER BY progress_pct DESC, is_public_share DESC, updated_at DESC, id DESC
                 LIMIT 1'
            );
            $stmt->execute([$guestId, $topicNorm, $langNorm, $levelNorm, $depthMode]);
        }

        $row = $stmt->fetch();
        return is_array($row) ? $row : null;
    }

    /**
     * @param array<string, mixed> $roadmapData
     * @param array<string, int|string> $usage
     * @return array<string, mixed>
     */
    private static function formatRoadmapResponse(
        string $roadmapId,
        array $roadmapData,
        bool $cacheHit,
        string $modelUsed,
        int $latencyMs,
        array $usage
    ): array {
        $modules = [];
        foreach ($roadmapData['modules'] ?? [] as $mod) {
            if (!is_array($mod)) {
                continue;
            }
            $deps = is_array($mod['dependsOn'] ?? null) ? $mod['dependsOn'] : [];
            $modules[] = [
                'id' => (string) ($mod['id'] ?? ''),
                'title' => (string) ($mod['title'] ?? ''),
                'objective' => (string) ($mod['objective'] ?? ''),
                'estimatedMinutes' => (int) ($mod['estimatedMinutes'] ?? 10),
                'dependsOn' => $deps,
                'keyConcepts' => is_array($mod['keyConcepts'] ?? null) ? $mod['keyConcepts'] : [],
                'status' => $deps === [] ? 'available' : 'locked',
                'scorePct' => null,
                'isRemediation' => false,
                'parentModuleId' => null,
                'remediationData' => null,
            ];
        }

        $resp = [
            'roadmapId' => $roadmapId,
            'cacheHit' => $cacheHit,
            'modelUsed' => $modelUsed,
            'latencyMs' => $latencyMs,
            'title' => (string) ($roadmapData['title'] ?? ''),
            'estimatedTotalMinutes' => (int) ($roadmapData['estimatedTotalMinutes'] ?? 30),
            'modules' => $modules,
        ];
        if ($usage !== []) {
            $resp['usage'] = $usage;
        }
        return $resp;
    }
}
