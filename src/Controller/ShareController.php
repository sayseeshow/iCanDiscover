<?php

declare(strict_types=1);

namespace App\Controller;

use App\Config\Env;
use App\Database\Connection;
use App\Http\Request;
use App\Http\Response;
use App\Security\AuthService;

final class ShareController
{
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
            Response::error('NOT_FOUND', 'Shared roadmap not found.', 404);
        }

        $graph = json_decode((string) $row['graph_json'], true);
        if (!is_array($graph)) {
            $graph = ['modules' => []];
        }

        $modulesSummary = [];
        foreach ($graph['modules'] ?? [] as $m) {
            if (!is_array($m)) {
                continue;
            }
            $modulesSummary[] = [
                'id' => (string) ($m['id'] ?? ''),
                'title' => (string) ($m['title'] ?? ''),
                'objective' => (string) ($m['objective'] ?? ''),
                'status' => (string) ($m['status'] ?? 'locked'),
                'isRemediation' => (bool) ($m['isRemediation'] ?? false),
            ];
        }

        Response::json([
            'title' => (string) $row['title'],
            'topic' => (string) $row['topic'],
            'language' => (string) $row['language'],
            'level' => (string) $row['level'],
            'depthMode' => (string) $row['depth_mode'],
            'progressPct' => (int) $row['progress_pct'],
            'graph' => $graph,
            'modulesSummary' => $modulesSummary,
        ]);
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
}
