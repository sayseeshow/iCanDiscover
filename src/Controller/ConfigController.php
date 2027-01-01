<?php

declare(strict_types=1);

namespace App\Controller;

use App\Config\Env;
use App\Http\Request;
use App\Http\Response;
use App\Security\AuthService;
use App\Support\TopicCanonicalizer;

final class ConfigController
{
    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function handle(Request $request, array $tenant, array $params): never
    {
        $user = $tenant['user'] ?? null;

        Response::json([
            'voiceMode' => Env::voiceMode(),
            'groundingAvailable' => Env::bool('ENABLE_GROUNDING', true),
            'urlContextAvailable' => Env::bool('ENABLE_URL_CONTEXT', true),
            'codeExecutionAvailable' => Env::bool('ENABLE_CODE_EXECUTION', true),
            'multimodalAvailable' => Env::bool('ENABLE_MULTIMODAL', true),
            'fileSearchAvailable' => Env::bool('ENABLE_FILE_SEARCH', false),
            'youtubeAvailable' => Env::bool('ENABLE_YOUTUBE_INPUT', true),
            'googleSignInEnabled' => AuthService::isGoogleSignInEnabled(),
            'user' => is_array($user) ? [
                'id' => (string) $user['id'],
                'name' => $user['name'] ?? null,
                'avatarUrl' => $user['avatar_url'] ?? null,
            ] : null,
            'demoTopics' => array_values(array_map(
                static fn(array $d): array => [
                    'slug' => $d['slug'],
                    'labelFr' => $d['labelFr'],
                    'labelEn' => $d['labelEn'],
                    'icon' => $d['icon'],
                ],
                TopicCanonicalizer::DEMO_TOPICS
            )),
        ]);
    }
}
