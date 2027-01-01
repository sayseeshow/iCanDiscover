<?php

declare(strict_types=1);

namespace App\Controller;

use App\Database\Connection;
use App\Gemini\GeminiClient;
use App\Http\Request;
use App\Http\Response;
use App\Support\MetricsRecorder;

final class HealthController
{
    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function handle(Request $request, array $tenant, array $params): never
    {
        $dbUp = false;
        $driver = Connection::driver();
        try {
            $pdo = Connection::get();
            $pdo->query('SELECT 1');
            $dbUp = true;
            $driver = Connection::driver();
        } catch (\Throwable) {
            $dbUp = false;
        }

        $ratio = $dbUp ? MetricsRecorder::cacheHitRatio() : 0.0;

        Response::json([
            'status' => $dbUp ? 'ok' : 'degraded',
            'db' => $dbUp ? 'up' : 'down',
            'dbDriver' => $driver,
            'geminiConfigured' => GeminiClient::isConfigured(),
            'cacheHitRatio' => $ratio,
            'activeModels' => [
                'primary' => GeminiClient::primaryModel(),
                'fast' => GeminiClient::fastModel(),
                'decision' => GeminiClient::decisionModel(),
            ],
            'phpVersion' => PHP_VERSION,
        ], $dbUp ? 200 : 503);
    }
}
