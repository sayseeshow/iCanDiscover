<?php

declare(strict_types=1);

namespace App\Validation;

/**
 * Pure-PHP recursive JSON schema validator + semantic verifier for DAGs,
 * SVG diagram contracts, and diagnostic quizzes.
 */
final class SchemaValidator
{
    /**
     * Validates data against a Gemini-compatible schema array.
     *
     * @param array<string, mixed> $schema
     * @return string[] List of validation error messages (empty when valid)
     */
    public static function validate(mixed $data, array $schema, string $path = '$'): array
    {
        $errors = [];
        $type = strtoupper((string) ($schema['type'] ?? ''));

        if ($type === 'OBJECT') {
            if (!is_array($data) || array_is_list($data) && $data !== []) {
                return [$path . ': expected object'];
            }
            $required = $schema['required'] ?? [];
            foreach ($required as $reqKey) {
                if (!array_key_exists($reqKey, $data)) {
                    $errors[] = $path . '.' . $reqKey . ': missing required property';
                }
            }
            $props = $schema['properties'] ?? [];
            foreach ($props as $propKey => $propSchema) {
                if (!array_key_exists($propKey, $data)) {
                    continue;
                }
                if ($data[$propKey] === null && !empty($propSchema['nullable'])) {
                    continue;
                }
                $errors = array_merge($errors, self::validate($data[$propKey], $propSchema, $path . '.' . $propKey));
            }
            return $errors;
        }

        if ($type === 'ARRAY') {
            if (!is_array($data) || (!array_is_list($data) && $data !== [])) {
                return [$path . ': expected array'];
            }
            $count = count($data);
            if (isset($schema['minItems']) && $count < (int) $schema['minItems']) {
                $errors[] = $path . ': expected at least ' . (int) $schema['minItems'] . ' items, got ' . $count;
            }
            if (isset($schema['maxItems']) && $count > (int) $schema['maxItems']) {
                $errors[] = $path . ': expected at most ' . (int) $schema['maxItems'] . ' items, got ' . $count;
            }
            if (isset($schema['items']) && is_array($schema['items'])) {
                foreach ($data as $idx => $item) {
                    $errors = array_merge($errors, self::validate($item, $schema['items'], $path . '[' . $idx . ']'));
                }
            }
            return $errors;
        }

        if ($type === 'STRING') {
            if (!is_string($data)) {
                return [$path . ': expected string'];
            }
            $len = mb_strlen($data);
            if (isset($schema['minLength']) && $len < (int) $schema['minLength']) {
                $errors[] = $path . ': string shorter than minLength ' . (int) $schema['minLength'];
            }
            if (isset($schema['maxLength']) && $len > (int) $schema['maxLength']) {
                $errors[] = $path . ': string exceeds maxLength ' . (int) $schema['maxLength'];
            }
            if (isset($schema['enum']) && is_array($schema['enum']) && !in_array($data, $schema['enum'], true)) {
                $errors[] = $path . ': value "' . $data . '" not in enum';
            }
            return $errors;
        }

        if ($type === 'INTEGER') {
            if (!is_int($data)) {
                return [$path . ': expected integer'];
            }
            if (isset($schema['minimum']) && $data < (int) $schema['minimum']) {
                $errors[] = $path . ': integer below minimum ' . (int) $schema['minimum'];
            }
            if (isset($schema['maximum']) && $data > (int) $schema['maximum']) {
                $errors[] = $path . ': integer above maximum ' . (int) $schema['maximum'];
            }
            return $errors;
        }

        if ($type === 'NUMBER') {
            if (!is_int($data) && !is_float($data)) {
                return [$path . ': expected number'];
            }
            return $errors;
        }

        if ($type === 'BOOLEAN') {
            if (!is_bool($data)) {
                return [$path . ': expected boolean'];
            }
            return $errors;
        }

        return $errors;
    }

    /**
     * Semantic verification for roadmap DAGs (valid dependency IDs + acyclicity).
     *
     * @param array<string, mixed> $roadmap
     * @return string[]
     */
    public static function validateRoadmapSemantics(array $roadmap): array
    {
        $errors = [];
        $modules = $roadmap['modules'] ?? [];
        if (!is_array($modules) || count($modules) < 3 || count($modules) > 6) {
            return ['roadmap.modules must contain 3 to 6 modules'];
        }

        $ids = [];
        $deps = [];
        foreach ($modules as $idx => $mod) {
            if (!is_array($mod) || empty($mod['id']) || !is_string($mod['id'])) {
                $errors[] = 'modules[' . $idx . '] missing valid id';
                continue;
            }
            $id = $mod['id'];
            if (isset($ids[$id])) {
                $errors[] = 'Duplicate module id: ' . $id;
            }
            $ids[$id] = true;
            $deps[$id] = is_array($mod['dependsOn'] ?? null) ? $mod['dependsOn'] : [];
        }

        foreach ($deps as $id => $depList) {
            foreach ($depList as $depId) {
                if (!is_string($depId) || !isset($ids[$depId])) {
                    $errors[] = 'Module ' . $id . ' depends on unknown module ' . (string) $depId;
                } elseif ($depId === $id) {
                    $errors[] = 'Module ' . $id . ' cannot depend on itself';
                }
            }
        }

        if ($errors !== []) {
            return $errors;
        }

        // Cycle detection via 3-color DFS (0 = unvisited, 1 = visiting, 2 = visited)
        $state = [];
        $hasCycle = false;
        $dfs = static function (string $node) use (&$dfs, &$state, &$deps, &$hasCycle): void {
            $state[$node] = 1;
            foreach ($deps[$node] ?? [] as $parent) {
                $pState = $state[$parent] ?? 0;
                if ($pState === 1) {
                    $hasCycle = true;
                    return;
                }
                if ($pState === 0) {
                    $dfs($parent);
                    if ($hasCycle) {
                        return;
                    }
                }
            }
            $state[$node] = 2;
        };

        foreach (array_keys($ids) as $nodeId) {
            if (($state[$nodeId] ?? 0) === 0) {
                $dfs($nodeId);
            }
        }

        if ($hasCycle) {
            $errors[] = 'Roadmap graph contains a dependency cycle (must be a DAG)';
        }

        return $errors;
    }

    /**
     * Semantic verification for module diagrams and remediation simplified diagrams.
     *
     * @param array<string, mixed> $diagram
     * @return string[]
     */
    public static function validateDiagramSemantics(array $diagram, bool $isSimplified = false): array
    {
        $errors = [];
        $type = (string) ($diagram['type'] ?? '');
        $allowed = $isSimplified
            ? ['concept_map', 'flowchart']
            : ['concept_map', 'flowchart', 'timeline', 'comparison', 'code_walkthrough', 'visual_svg'];

        if (!in_array($type, $allowed, true)) {
            return ['diagram.type "' . $type . '" is invalid'];
        }

        $fallback = $diagram['fallbackNodes'] ?? null;
        if (!is_array($fallback) || count($fallback) < 2 || count($fallback) > 10) {
            $errors[] = 'diagram.fallbackNodes must contain 2 to 10 items';
        }

        if ($type === 'concept_map' || $type === 'flowchart') {
            $nodes = $diagram['nodes'] ?? null;
            $edges = $diagram['edges'] ?? null;
            $minNodes = $isSimplified ? 2 : 3;
            $maxNodes = $isSimplified ? 6 : 10;
            if (!is_array($nodes) || count($nodes) < $minNodes || count($nodes) > $maxNodes) {
                $errors[] = 'diagram.nodes must contain ' . $minNodes . ' to ' . $maxNodes . ' nodes';
                return $errors;
            }
            $nodeIds = [];
            foreach ($nodes as $n) {
                if (!is_array($n) || empty($n['id']) || !is_string($n['id'])) {
                    $errors[] = 'diagram node missing id';
                    continue;
                }
                $nodeIds[$n['id']] = true;
            }
            if (!is_array($edges)) {
                $errors[] = 'diagram.edges must be an array';
            } else {
                foreach ($edges as $idx => $e) {
                    if (!is_array($e) || empty($e['from']) || empty($e['to'])) {
                        $errors[] = 'diagram.edges[' . $idx . '] missing from/to';
                        continue;
                    }
                    if (!isset($nodeIds[$e['from']]) || !isset($nodeIds[$e['to']])) {
                        $errors[] = 'diagram.edges[' . $idx . '] references unknown node';
                    }
                }
            }
        } elseif ($type === 'timeline') {
            $steps = $diagram['steps'] ?? null;
            if (!is_array($steps) || count($steps) < 3 || count($steps) > 8) {
                $errors[] = 'timeline diagram.steps must contain 3 to 8 steps';
            }
        } elseif ($type === 'comparison') {
            $cols = $diagram['columns'] ?? null;
            if (!is_array($cols) || count($cols) < 2 || count($cols) > 4) {
                $errors[] = 'comparison diagram.columns must contain 2 to 4 columns';
            }
        } elseif ($type === 'code_walkthrough') {
            $lines = $diagram['codeLines'] ?? null;
            if (!is_array($lines) || count($lines) < 3 || count($lines) > 25) {
                $errors[] = 'code_walkthrough diagram.codeLines must contain 3 to 25 lines';
            }
        } elseif ($type === 'visual_svg') {
            $svg = $diagram['svgMarkup'] ?? null;
            if (!is_string($svg) || trim($svg) === '') {
                $errors[] = 'visual_svg diagram.svgMarkup must be a non-empty SVG string';
            } else {
                $len = mb_strlen($svg);
                if ($len < 40 || $len > 24000) {
                    $errors[] = 'visual_svg diagram.svgMarkup length out of bounds (40..24000 chars)';
                }
                if (stripos($svg, '<svg') === false || stripos($svg, '</svg>') === false) {
                    $errors[] = 'visual_svg diagram.svgMarkup must contain a complete <svg>...</svg> element';
                }
                if (preg_match('/<\s*(script|foreignobject|iframe|object|embed|style)\b|javascript:|vbscript:|\bon[a-z]+\s*=/i', $svg) === 1) {
                    $errors[] = 'visual_svg diagram.svgMarkup contains disallowed tags or active attributes';
                }
            }
        }

        return $errors;
    }

    /**
     * @param array<int, array<string, mixed>> $quiz
     * @return string[]
     */
    public static function validateQuizSemantics(array $quiz, int $minQuestions = 3, int $maxQuestions = 4): array
    {
        $errors = [];
        $count = count($quiz);
        if ($count < $minQuestions || $count > $maxQuestions) {
            return ['quiz must contain ' . $minQuestions . ' to ' . $maxQuestions . ' questions'];
        }
        foreach ($quiz as $idx => $q) {
            $options = $q['options'] ?? [];
            $correct = $q['correctIndex'] ?? -1;
            if (!is_array($options) || count($options) < 2 || count($options) > 5) {
                $errors[] = 'quiz[' . $idx . '].options must have 2 to 5 choices';
                continue;
            }
            if (!is_int($correct) || $correct < 0 || $correct >= count($options)) {
                $errors[] = 'quiz[' . $idx . '].correctIndex out of bounds';
            }
        }
        return $errors;
    }
}
