<?php

declare(strict_types=1);

namespace App\Gemini;

/**
 * Strict Gemini `responseSchema` definitions aligned with API contract §9.2 & §9.3.
 */
final class SchemaDefinitions
{
    /**
     * @return array<string, mixed>
     */
    public static function decisionTriage(): array
    {
        return [
            'type' => 'OBJECT',
            'required' => ['isSafe', 'needsGrounding', 'needsCodeVerification', 'detectedLanguage', 'isRtl'],
            'properties' => [
                'isSafe' => ['type' => 'BOOLEAN'],
                'refusalCategory' => [
                    'type' => 'STRING',
                    'nullable' => true,
                    'enum' => ['clinical_medical', 'mental_health', 'clinical_nutrition', 'personalized_coaching', 'unsafe'],
                ],
                'refusalReason' => ['type' => 'STRING', 'nullable' => true],
                'needsGrounding' => ['type' => 'BOOLEAN'],
                'needsCodeVerification' => ['type' => 'BOOLEAN'],
                'detectedLanguage' => ['type' => 'STRING'],
                'isRtl' => ['type' => 'BOOLEAN'],
            ],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function scope(): array
    {
        return [
            'type' => 'OBJECT',
            'required' => ['detectedLanguage', 'isRtl', 'isSafe', 'needsGrounding', 'needsCodeVerification', 'questions'],
            'properties' => [
                'detectedLanguage' => ['type' => 'STRING'],
                'isRtl' => ['type' => 'BOOLEAN'],
                'isSafe' => ['type' => 'BOOLEAN'],
                'refusalCategory' => [
                    'type' => 'STRING',
                    'nullable' => true,
                    'enum' => ['clinical_medical', 'mental_health', 'clinical_nutrition', 'personalized_coaching', 'unsafe'],
                ],
                'refusalReason' => ['type' => 'STRING', 'nullable' => true],
                'needsGrounding' => ['type' => 'BOOLEAN'],
                'needsCodeVerification' => ['type' => 'BOOLEAN'],
                'materialContext' => ['type' => 'STRING', 'nullable' => true],
                'videoTimestamps' => [
                    'type' => 'ARRAY',
                    'nullable' => true,
                    'items' => [
                        'type' => 'OBJECT',
                        'required' => ['timeSec', 'label'],
                        'properties' => [
                            'timeSec' => ['type' => 'INTEGER'],
                            'label' => ['type' => 'STRING'],
                        ],
                    ],
                ],
                'questions' => [
                    'type' => 'ARRAY',
                    'minItems' => 0,
                    'maxItems' => 3,
                    'items' => [
                        'type' => 'OBJECT',
                        'required' => ['id', 'label', 'options'],
                        'properties' => [
                            'id' => ['type' => 'STRING'],
                            'label' => ['type' => 'STRING'],
                            'options' => [
                                'type' => 'ARRAY',
                                'minItems' => 2,
                                'maxItems' => 4,
                                'items' => [
                                    'type' => 'OBJECT',
                                    'required' => ['id', 'label'],
                                    'properties' => [
                                        'id' => ['type' => 'STRING'],
                                        'label' => ['type' => 'STRING'],
                                    ],
                                ],
                            ],
                        ],
                    ],
                ],
            ],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function roadmap(): array
    {
        return [
            'type' => 'OBJECT',
            'required' => ['title', 'estimatedTotalMinutes', 'modules'],
            'properties' => [
                'title' => ['type' => 'STRING'],
                'estimatedTotalMinutes' => ['type' => 'INTEGER'],
                'modules' => [
                    'type' => 'ARRAY',
                    'minItems' => 3,
                    'maxItems' => 6,
                    'items' => [
                        'type' => 'OBJECT',
                        'required' => ['id', 'title', 'objective', 'estimatedMinutes', 'dependsOn', 'keyConcepts'],
                        'properties' => [
                            'id' => ['type' => 'STRING'],
                            'title' => ['type' => 'STRING'],
                            'objective' => ['type' => 'STRING'],
                            'estimatedMinutes' => ['type' => 'INTEGER'],
                            'dependsOn' => [
                                'type' => 'ARRAY',
                                'items' => ['type' => 'STRING'],
                            ],
                            'keyConcepts' => [
                                'type' => 'ARRAY',
                                'minItems' => 2,
                                'maxItems' => 5,
                                'items' => ['type' => 'STRING'],
                            ],
                        ],
                    ],
                ],
            ],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function module(): array
    {
        return [
            'type' => 'OBJECT',
            'required' => ['summary', 'explanationSteps', 'analogy', 'keyTakeaways', 'diagram', 'quiz'],
            'properties' => [
                'summary' => ['type' => 'STRING'],
                'explanationSteps' => [
                    'type' => 'ARRAY',
                    'minItems' => 2,
                    'maxItems' => 5,
                    'items' => [
                        'type' => 'OBJECT',
                        'required' => ['title', 'body'],
                        'properties' => [
                            'title' => ['type' => 'STRING'],
                            'body' => ['type' => 'STRING'],
                        ],
                    ],
                ],
                'analogy' => ['type' => 'STRING'],
                'keyTakeaways' => [
                    'type' => 'ARRAY',
                    'minItems' => 3,
                    'maxItems' => 3,
                    'items' => ['type' => 'STRING'],
                ],
                'videoJumpSec' => ['type' => 'INTEGER', 'nullable' => true],
                'diagram' => self::diagramSchema(false),
                'quiz' => [
                    'type' => 'ARRAY',
                    'minItems' => 3,
                    'maxItems' => 4,
                    'items' => [
                        'type' => 'OBJECT',
                        'required' => ['id', 'question', 'options', 'correctIndex', 'explanation', 'conceptTag', 'cognitiveLevel'],
                        'properties' => [
                            'id' => ['type' => 'STRING'],
                            'question' => ['type' => 'STRING'],
                            'options' => [
                                'type' => 'ARRAY',
                                'minItems' => 3,
                                'maxItems' => 4,
                                'items' => ['type' => 'STRING'],
                            ],
                            'correctIndex' => ['type' => 'INTEGER'],
                            'explanation' => ['type' => 'STRING'],
                            'conceptTag' => ['type' => 'STRING'],
                            'cognitiveLevel' => [
                                'type' => 'STRING',
                                'enum' => ['recall', 'apply', 'analyze'],
                            ],
                        ],
                    ],
                ],
            ],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function remediate(): array
    {
        return [
            'type' => 'OBJECT',
            'required' => ['title', 'explanation', 'newAnalogy', 'simplifiedDiagram', 'miniCheck'],
            'properties' => [
                'title' => ['type' => 'STRING'],
                'explanation' => ['type' => 'STRING'],
                'newAnalogy' => ['type' => 'STRING'],
                'simplifiedDiagram' => self::diagramSchema(true),
                'miniCheck' => [
                    'type' => 'ARRAY',
                    'minItems' => 1,
                    'maxItems' => 2,
                    'items' => [
                        'type' => 'OBJECT',
                        'required' => ['id', 'question', 'options', 'correctIndex', 'explanation'],
                        'properties' => [
                            'id' => ['type' => 'STRING'],
                            'question' => ['type' => 'STRING'],
                            'options' => [
                                'type' => 'ARRAY',
                                'minItems' => 3,
                                'maxItems' => 4,
                                'items' => ['type' => 'STRING'],
                            ],
                            'correctIndex' => ['type' => 'INTEGER'],
                            'explanation' => ['type' => 'STRING'],
                        ],
                    ],
                ],
            ],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function probe(): array
    {
        return [
            'type' => 'OBJECT',
            'required' => ['title', 'cardBody'],
            'properties' => [
                'title' => ['type' => 'STRING'],
                'cardBody' => ['type' => 'STRING'],
                'revealAnswer' => ['type' => 'STRING', 'nullable' => true],
            ],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private static function diagramSchema(bool $simplified): array
    {
        $props = [
            'type' => [
                'type' => 'STRING',
                'enum' => $simplified
                    ? ['concept_map', 'flowchart']
                    : ['concept_map', 'flowchart', 'timeline', 'comparison', 'code_walkthrough', 'visual_svg'],
            ],
            'title' => ['type' => 'STRING'],
            'nodes' => [
                'type' => 'ARRAY',
                'nullable' => true,
                'items' => [
                    'type' => 'OBJECT',
                    'required' => ['id', 'label', 'description'],
                    'properties' => [
                        'id' => ['type' => 'STRING'],
                        'label' => ['type' => 'STRING'],
                        'description' => ['type' => 'STRING'],
                        'group' => ['type' => 'STRING', 'nullable' => true],
                        'kind' => [
                            'type' => 'STRING',
                            'nullable' => true,
                            'enum' => ['start', 'step', 'decision', 'end'],
                        ],
                    ],
                ],
            ],
            'edges' => [
                'type' => 'ARRAY',
                'nullable' => true,
                'items' => [
                    'type' => 'OBJECT',
                    'required' => ['from', 'to'],
                    'properties' => [
                        'from' => ['type' => 'STRING'],
                        'to' => ['type' => 'STRING'],
                        'label' => ['type' => 'STRING', 'nullable' => true],
                        'condition' => ['type' => 'STRING', 'nullable' => true],
                    ],
                ],
            ],
            'fallbackNodes' => [
                'type' => 'ARRAY',
                'minItems' => 2,
                'maxItems' => 10,
                'items' => [
                    'type' => 'OBJECT',
                    'required' => ['id', 'label', 'summary'],
                    'properties' => [
                        'id' => ['type' => 'STRING'],
                        'label' => ['type' => 'STRING'],
                        'summary' => ['type' => 'STRING'],
                    ],
                ],
            ],
        ];

        if (!$simplified) {
            $props['steps'] = [
                'type' => 'ARRAY',
                'nullable' => true,
                'items' => [
                    'type' => 'OBJECT',
                    'required' => ['id', 'order', 'timeLabel', 'label', 'description'],
                    'properties' => [
                        'id' => ['type' => 'STRING'],
                        'order' => ['type' => 'INTEGER'],
                        'timeLabel' => ['type' => 'STRING'],
                        'label' => ['type' => 'STRING'],
                        'description' => ['type' => 'STRING'],
                    ],
                ],
            ];
            $props['columns'] = [
                'type' => 'ARRAY',
                'nullable' => true,
                'items' => [
                    'type' => 'OBJECT',
                    'required' => ['id', 'title', 'summary', 'points'],
                    'properties' => [
                        'id' => ['type' => 'STRING'],
                        'title' => ['type' => 'STRING'],
                        'summary' => ['type' => 'STRING'],
                        'points' => [
                            'type' => 'ARRAY',
                            'items' => ['type' => 'STRING'],
                        ],
                    ],
                ],
            ];
            $props['language'] = ['type' => 'STRING', 'nullable' => true];
            $props['codeLines'] = [
                'type' => 'ARRAY',
                'nullable' => true,
                'items' => [
                    'type' => 'OBJECT',
                    'required' => ['lineNumber', 'code'],
                    'properties' => [
                        'lineNumber' => ['type' => 'INTEGER'],
                        'code' => ['type' => 'STRING'],
                        'annotation' => ['type' => 'STRING', 'nullable' => true],
                    ],
                ],
            ];
            $props['svgMarkup'] = ['type' => 'STRING', 'nullable' => true];
            $props['caption'] = ['type' => 'STRING', 'nullable' => true];
        }

        return [
            'type' => 'OBJECT',
            'required' => ['type', 'title', 'fallbackNodes'],
            'properties' => $props,
        ];
    }
}
