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
        $previewSvgs = self::resolvePreviewSvgs($pdo, array_slice($kept, 0, 6));

        return array_map(static fn(array $r): array => [
            'id' => (string) $r['id'],
            'topic' => (string) $r['topic'],
            'title' => (string) $r['title'],
            'language' => (string) $r['language'],
            'progressPct' => (int) $r['progress_pct'],
            'updatedAt' => (string) $r['updated_at'],
            'previewSvg' => $previewSvgs[(string) $r['id']] ?? null,
        ], $kept);
    }

    /**
     * Resolves an optional LLM-generated `visual_svg` preview illustration for the
     * most recent roadmaps from cached module contents (`module_contents`).
     *
     * @param array<int, array<string, mixed>> $roadmaps
     * @return array<string, string> Map of roadmap ID => sanitized SVG markup
     */
    private static function resolvePreviewSvgs(\PDO $pdo, array $roadmaps): array
    {
        if ($roadmaps === []) {
            return [];
        }

        $ids = [];
        $topicNorms = [];
        foreach ($roadmaps as $r) {
            $id = (string) ($r['id'] ?? '');
            $norm = trim((string) ($r['topic_normalized'] ?? ''));
            if ($id !== '') {
                $ids[] = $id;
            }
            if ($norm !== '') {
                $topicNorms[$norm] = true;
            }
        }
        $topicList = array_keys($topicNorms);
        if ($ids === [] || $topicList === []) {
            return [];
        }

        // Load module order/titles for just the top recent roadmaps so we pick the earliest visual_svg module.
        $idPlaceholders = implode(',', array_fill(0, count($ids), '?'));
        $gStmt = $pdo->prepare("SELECT id, graph_json FROM roadmaps WHERE id IN ({$idPlaceholders})");
        $gStmt->execute($ids);
        /** @var array<string, string[]> $moduleTitlesByRoadmap */
        $moduleTitlesByRoadmap = [];
        foreach ($gStmt->fetchAll() as $gRow) {
            $rid = (string) ($gRow['id'] ?? '');
            $graph = json_decode((string) ($gRow['graph_json'] ?? ''), true);
            $titles = [];
            if (is_array($graph) && is_array($graph['modules'] ?? null)) {
                foreach ($graph['modules'] as $mod) {
                    if (is_array($mod) && !empty($mod['title']) && empty($mod['isRemediation'])) {
                        $titles[] = mb_strtolower(trim((string) $mod['title']), 'UTF-8');
                    }
                }
            }
            $moduleTitlesByRoadmap[$rid] = $titles;
        }

        $topicPlaceholders = implode(',', array_fill(0, count($topicList), '?'));
        $mStmt = $pdo->prepare(
            "SELECT topic_normalized, language, module_title, content_json
             FROM module_contents
             WHERE endpoint = 'module'
               AND topic_normalized IN ({$topicPlaceholders})
               AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)
               AND content_json LIKE ?
             ORDER BY created_at DESC"
        );
        $mStmt->execute(array_merge($topicList, ['%"visual_svg"%']));

        /** @var array<string, array<int, array{moduleTitle: string, svg: string}>> $byTopicLang */
        $byTopicLang = [];
        foreach ($mStmt->fetchAll() as $row) {
            $content = json_decode((string) ($row['content_json'] ?? ''), true);
            if (!is_array($content)) {
                continue;
            }
            $diag = $content['diagram'] ?? null;
            if (!is_array($diag) || ($diag['type'] ?? '') !== 'visual_svg') {
                continue;
            }
            $svg = trim((string) ($diag['svgMarkup'] ?? ''));
            $len = strlen($svg);
            if (
                $len < 40
                || $len > 24000
                || stripos($svg, '<svg') === false
                || stripos($svg, '</svg>') === false
                || preg_match('/<\s*(script|foreignobject|iframe|object|embed|style)\b|javascript:|vbscript:|\bon[a-z]+\s*=/i', $svg) === 1
            ) {
                continue;
            }
            $key = (string) ($row['topic_normalized'] ?? '') . '|' . strtolower((string) ($row['language'] ?? ''));
            $byTopicLang[$key][] = [
                'moduleTitle' => mb_strtolower(trim((string) ($row['module_title'] ?? '')), 'UTF-8'),
                'svg' => $svg,
            ];
        }

        if ($byTopicLang === []) {
            return [];
        }

        $previews = [];
        foreach ($roadmaps as $r) {
            $rid = (string) ($r['id'] ?? '');
            $key = (string) ($r['topic_normalized'] ?? '') . '|' . strtolower((string) ($r['language'] ?? ''));
            $candidates = $byTopicLang[$key] ?? [];
            if ($candidates === []) {
                continue;
            }

            $matched = null;
            $orderedTitles = $moduleTitlesByRoadmap[$rid] ?? [];
            foreach ($orderedTitles as $modTitle) {
                foreach ($candidates as $cand) {
                    if ($cand['moduleTitle'] !== '' && $cand['moduleTitle'] === $modTitle) {
                        $matched = $cand['svg'];
                        break 2;
                    }
                }
            }
            if ($matched === null) {
                $matched = $candidates[0]['svg'];
            }
            $previews[$rid] = $matched;
        }

        return $previews;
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
