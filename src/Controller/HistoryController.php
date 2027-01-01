<?php

declare(strict_types=1);

namespace App\Controller;

use App\Database\Connection;
use App\Http\Request;
use App\Http\Response;

final class HistoryController
{
    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function list(Request $request, array $tenant, array $params): never
    {
        $pdo = Connection::get();
        $userId = $tenant['userId'];
        $guestId = $tenant['guestSessionId'];

        if ($userId !== null) {
            $stmt = $pdo->prepare(
                'SELECT id, topic, title, language, progress_pct, updated_at
                 FROM roadmaps
                 WHERE user_id = ?
                 ORDER BY updated_at DESC
                 LIMIT 50'
            );
            $stmt->execute([$userId]);
        } elseif ($guestId !== null) {
            $stmt = $pdo->prepare(
                'SELECT id, topic, title, language, progress_pct, updated_at
                 FROM roadmaps
                 WHERE guest_session_id = ? AND user_id IS NULL
                 ORDER BY updated_at DESC
                 LIMIT 50'
            );
            $stmt->execute([$guestId]);
        } else {
            Response::json(['roadmaps' => []]);
        }

        $rows = $stmt->fetchAll();
        $roadmaps = array_map(static fn(array $r): array => [
            'id' => (string) $r['id'],
            'topic' => (string) $r['topic'],
            'title' => (string) $r['title'],
            'language' => (string) $r['language'],
            'progressPct' => (int) $r['progress_pct'],
            'updatedAt' => (string) $r['updated_at'],
        ], is_array($rows) ? $rows : []);

        Response::json(['roadmaps' => $roadmaps]);
    }

    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function delete(Request $request, array $tenant, array $params): never
    {
        $id = $params['id'] ?? '';
        if ($id === '') {
            Response::error('INVALID_INPUT', 'Missing roadmap ID.', 400);
        }

        $pdo = Connection::get();
        $userId = $tenant['userId'];
        $guestId = $tenant['guestSessionId'];

        if ($userId !== null) {
            $stmt = $pdo->prepare('DELETE FROM roadmaps WHERE id = ? AND user_id = ?');
            $stmt->execute([$id, $userId]);
        } elseif ($guestId !== null) {
            $stmt = $pdo->prepare('DELETE FROM roadmaps WHERE id = ? AND guest_session_id = ? AND user_id IS NULL');
            $stmt->execute([$id, $guestId]);
        } else {
            Response::error('NOT_FOUND', 'Roadmap not found.', 404);
        }

        if ($stmt->rowCount() === 0) {
            Response::error('NOT_FOUND', 'Roadmap not found.', 404);
        }

        Response::json(['deleted' => true]);
    }
}
