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
        Response::json(['roadmaps' => self::listForTenant($tenant)]);
    }

    /**
     * Lists tenant-owned roadmaps with duplicate collapsing and safe pruning of
     * untouched 0%-progress unshared duplicate rows.
     *
     * @param array<string, mixed> $tenant
     * @return array<int, array<string, mixed>>
     */
    public static function listForTenant(array $tenant): array
    {
        $pdo = Connection::get();
        $userId = $tenant['userId'] ?? null;
        $guestId = $tenant['guestSessionId'] ?? null;

        if ($userId !== null) {
            $stmt = $pdo->prepare(
                'SELECT id, topic, topic_normalized, title, language, level, depth_mode, progress_pct, is_public_share, updated_at
                 FROM roadmaps
                 WHERE user_id = ?
                 ORDER BY updated_at DESC, id DESC
                 LIMIT 200'
            );
            $stmt->execute([$userId]);
        } elseif ($guestId !== null) {
            $stmt = $pdo->prepare(
                'SELECT id, topic, topic_normalized, title, language, level, depth_mode, progress_pct, is_public_share, updated_at
                 FROM roadmaps
                 WHERE guest_session_id = ? AND user_id IS NULL
                 ORDER BY updated_at DESC, id DESC
                 LIMIT 200'
            );
            $stmt->execute([$guestId]);
        } else {
            return [];
        }

        $rows = $stmt->fetchAll();
        if (!is_array($rows) || $rows === []) {
            return [];
        }

        /** @var array<string, array<int, array<string, mixed>>> $groups */
        $groups = [];
        foreach ($rows as $row) {
            $dedupKey = implode('|', [
                mb_strtolower(trim((string) ($row['topic_normalized'] ?? '')), 'UTF-8'),
                strtolower(trim((string) ($row['language'] ?? ''))),
                strtolower(trim((string) ($row['level'] ?? ''))),
                strtolower(trim((string) ($row['depth_mode'] ?? ''))),
                mb_strtolower(trim((string) ($row['title'] ?? '')), 'UTF-8'),
            ]);
            $groups[$dedupKey][] = $row;
        }

        $kept = [];
        $pruneCandidateIds = [];
        $pruneCandidatesById = [];

        foreach ($groups as $group) {
            usort($group, static function (array $a, array $b): int {
                $progCmp = (int) ($b['progress_pct'] ?? 0) <=> (int) ($a['progress_pct'] ?? 0);
                if ($progCmp !== 0) {
                    return $progCmp;
                }
                $shareCmp = (int) ($b['is_public_share'] ?? 0) <=> (int) ($a['is_public_share'] ?? 0);
                if ($shareCmp !== 0) {
                    return $shareCmp;
                }
                $dateCmp = strcmp((string) ($b['updated_at'] ?? ''), (string) ($a['updated_at'] ?? ''));
                if ($dateCmp !== 0) {
                    return $dateCmp;
                }
                return strcmp((string) ($b['id'] ?? ''), (string) ($a['id'] ?? ''));
            });

            $kept[] = $group[0];
            $count = count($group);
            for ($i = 1; $i < $count; $i++) {
                $loser = $group[$i];
                $loserId = (string) $loser['id'];
                if ((int) ($loser['progress_pct'] ?? 0) === 0 && (int) ($loser['is_public_share'] ?? 0) === 0) {
                    $pruneCandidateIds[] = $loserId;
                    $pruneCandidatesById[$loserId] = $loser;
                } else {
                    $kept[] = $loser;
                }
            }
        }

        if ($pruneCandidateIds !== []) {
            $placeholders = implode(',', array_fill(0, count($pruneCandidateIds), '?'));
            $qaStmt = $pdo->prepare("SELECT DISTINCT roadmap_id FROM quiz_attempts WHERE roadmap_id IN ({$placeholders})");
            $qaStmt->execute($pruneCandidateIds);
            $withAttempts = array_flip(array_map('strval', $qaStmt->fetchAll(\PDO::FETCH_COLUMN)));

            $deleteIds = [];
            foreach ($pruneCandidateIds as $cid) {
                if (isset($withAttempts[$cid])) {
                    $kept[] = $pruneCandidatesById[$cid];
                } else {
                    $deleteIds[] = $cid;
                }
            }

            if ($deleteIds !== []) {
                $delPlaceholders = implode(',', array_fill(0, count($deleteIds), '?'));
                $delStmt = $pdo->prepare("DELETE FROM roadmaps WHERE id IN ({$delPlaceholders})");
                $delStmt->execute($deleteIds);
            }
        }

        usort($kept, static function (array $a, array $b): int {
            $dateCmp = strcmp((string) ($b['updated_at'] ?? ''), (string) ($a['updated_at'] ?? ''));
            if ($dateCmp !== 0) {
                return $dateCmp;
            }
            return strcmp((string) ($b['id'] ?? ''), (string) ($a['id'] ?? ''));
        });

        $kept = array_slice($kept, 0, 50);

        return array_map(static fn(array $r): array => [
            'id' => (string) $r['id'],
            'topic' => (string) $r['topic'],
            'title' => (string) $r['title'],
            'language' => (string) $r['language'],
            'progressPct' => (int) $r['progress_pct'],
            'updatedAt' => (string) $r['updated_at'],
        ], $kept);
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
