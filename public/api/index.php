<?php

declare(strict_types=1);

use App\Controller\AuthController;
use App\Controller\ConfigController;
use App\Controller\HealthController;
use App\Controller\HistoryController;
use App\Controller\ModuleController;
use App\Controller\ProbeController;
use App\Controller\RemediateController;
use App\Controller\RoadmapController;
use App\Controller\ScopeController;
use App\Controller\ShareController;
use App\Controller\VoiceController;
use App\Gemini\GeminiInvalidJsonException;
use App\Gemini\GeminiRateLimitException;
use App\Gemini\GeminiSafetyException;
use App\Http\CsrfGuard;
use App\Http\RateLimiter;
use App\Http\Request;
use App\Http\Response;
use App\Http\Router;
use App\Security\AuthService;
use App\Support\LogRedactor;
use App\Support\SocialMetaRenderer;

// Built-in `php -S` static & SPA fallback support when invoked as router script or index
if (PHP_SAPI === 'cli-server') {
    $uriPath = (string) (parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/');
    if (!str_starts_with($uriPath, '/api')) {
        $publicDir = dirname(__DIR__);
        if (preg_match('#^/assets/v[0-9A-Za-z]+/(.+)$#', $uriPath, $m) === 1) {
            $assetPath = realpath($publicDir . '/assets/' . $m[1]);
            $assetsRoot = realpath($publicDir . '/assets');
            if ($assetPath !== false && $assetsRoot !== false && str_starts_with($assetPath, $assetsRoot) && is_file($assetPath)) {
                $ext = strtolower(pathinfo($assetPath, PATHINFO_EXTENSION));
                $mime = match ($ext) {
                    'css' => 'text/css; charset=utf-8',
                    'js', 'mjs' => 'application/javascript; charset=utf-8',
                    'svg' => 'image/svg+xml',
                    'png' => 'image/png',
                    'jpg', 'jpeg' => 'image/jpeg',
                    default => 'application/octet-stream',
                };
                header('Content-Type: ' . $mime);
                readfile($assetPath);
                return true;
            }
        }
        $target = $publicDir . $uriPath;
        if ($uriPath !== '/' && is_file($target)) {
            return false;
        }
        $isShareRoute = preg_match('#^/share/[A-Za-z0-9]+$#', $uriPath) === 1;
        if ($uriPath === '/' && empty($_GET['lang'])) {
            header('Content-Type: text/html; charset=utf-8');
            readfile($publicDir . '/index.html');
            return true;
        }
        if ($uriPath !== '/' && !$isShareRoute) {
            http_response_code(404);
            echo 'Not Found';
            return true;
        }
    }
}

require_once dirname(__DIR__, 2) . '/src/bootstrap.php';

set_error_handler(static function (int $severity, string $message, string $file, int $line): bool {
    if (!(error_reporting() & $severity) || ($severity & (E_DEPRECATED | E_USER_DEPRECATED)) !== 0) {
        return false;
    }
    throw new \ErrorException($message, 0, $severity, $file, $line);
});

$rawMethod = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
$rawPath = (string) (parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/');
if (in_array($rawMethod, ['GET', 'HEAD'], true)) {
    if ($rawPath === '/' && isset($_GET['lang']) && is_string($_GET['lang'])) {
        $html = SocialMetaRenderer::renderHomePage(dirname(__DIR__), $_GET['lang']);
        if ($html !== '') {
            http_response_code(200);
            Response::securityHeaders(false);
            header('Content-Type: text/html; charset=utf-8');
            header('Cache-Control: no-cache, no-store, must-revalidate');
            if ($rawMethod !== 'HEAD') {
                echo $html;
            }
            exit;
        }
    }
    if (preg_match('#^/share/([A-Za-z0-9]+)$#', $rawPath, $shareMatch) === 1) {
        $moduleId = isset($_GET['m']) && is_string($_GET['m']) ? $_GET['m'] : null;
        $html = SocialMetaRenderer::renderSharePage(dirname(__DIR__), $shareMatch[1], $moduleId);
        if ($html !== '') {
            http_response_code(200);
            Response::securityHeaders(false);
            header('Content-Type: text/html; charset=utf-8');
            header('Cache-Control: no-cache, no-store, must-revalidate');
            if ($rawMethod !== 'HEAD') {
                echo $html;
            }
            exit;
        }
        http_response_code(404);
        echo 'Not Found';
        exit;
    }
}

set_exception_handler(static function (\Throwable $e): void {
    LogRedactor::logError('Unhandled API exception', $e);
    if ($e instanceof \InvalidArgumentException) {
        Response::error('INVALID_INPUT', $e->getMessage(), 400);
    }
    if ($e instanceof GeminiSafetyException) {
        Response::error('SAFETY_BLOCK', 'This request cannot be processed under safety guidelines.', 422);
    }
    if ($e instanceof GeminiRateLimitException) {
        Response::error('RATE_LIMITED', 'AI service is temporarily busy. Please retry in a moment or try a demo.', 429, 30);
    }
    Response::error('INTERNAL_ERROR', 'An unexpected server error occurred. Please try again.', 500);
});

$request = Request::fromGlobals();
Response::applyCors($request);

if ($request->method === 'OPTIONS') {
    if (!headers_sent()) {
        http_response_code(204);
        Response::securityHeaders(true);
    }
    exit;
}

// Enforce CSRF checks on all state-changing HTTP methods
CsrfGuard::validate($request);

$router = new Router();

// Public health & configuration
$router->get('/api/health', [HealthController::class, 'handle']);
$router->get('/api/config', [ConfigController::class, 'handle']);

// Optional Google OAuth 2.0 PKCE authentication
$router->get('/api/auth/google/start', [AuthController::class, 'start']);
$router->get('/api/auth/google/callback', [AuthController::class, 'callback']);
$router->post('/api/auth/logout', [AuthController::class, 'logout']);

// History & Saved Roadmaps (multi-tenant isolated)
$router->get('/api/history', [HistoryController::class, 'list']);
$router->delete('/api/history/:id', [HistoryController::class, 'delete']);
$router->get('/api/roadmaps/:id', [RoadmapController::class, 'getOne']);
$router->post('/api/roadmaps/:id/quiz', [RoadmapController::class, 'saveQuiz']);

// Public read-only sharing & cloning
$router->post('/api/roadmaps/:id/share', [ShareController::class, 'create']);
$router->get('/api/share/:shareToken', [ShareController::class, 'getPublic']);
$router->post('/api/share/:shareToken/clone', [ShareController::class, 'cloneToSession']);

// Core Gemini Learning Pipeline
$router->post('/api/scope', [ScopeController::class, 'handle']);
$router->post('/api/roadmap', [RoadmapController::class, 'create']);
$router->post('/api/module', [ModuleController::class, 'handle']);
$router->post('/api/remediate', [RemediateController::class, 'handle']);
$router->post('/api/concept/probe', [ProbeController::class, 'handle']);

// Optional Voice Mode (feature-flagged)
$router->post('/api/voice/token', [VoiceController::class, 'token']);
$router->post('/api/voice/transcribe', [VoiceController::class, 'transcribe']);
$router->post('/api/voice/tts', [VoiceController::class, 'tts']);

$match = $router->match($request->method, $request->path);
if ($match === null) {
    Response::error('NOT_FOUND', 'Endpoint not found.', 404);
}

$tenant = AuthService::resolveTenant($request);

// General API rate limit (exempt health check so uptime probes never trip 429)
if ($request->path !== '/api/health') {
    RateLimiter::checkGeneralApi($tenant['tenantKey'], $request->clientIp());
}

try {
    ($match['handler'])($request, $tenant, $match['params']);
} catch (\InvalidArgumentException $e) {
    Response::error('INVALID_INPUT', $e->getMessage(), 400);
} catch (GeminiSafetyException $e) {
    Response::error('SAFETY_BLOCK', 'This content cannot be generated under safety policies.', 422);
} catch (GeminiRateLimitException $e) {
    Response::error('RATE_LIMITED', 'AI service quota temporarily reached. Try a cached demo or retry shortly.', 429, 30);
} catch (GeminiInvalidJsonException $e) {
    LogRedactor::logError('Upstream Gemini invalid JSON', $e);
    Response::error('UPSTREAM_GEMINI_ERROR', 'AI generation returned an incomplete response. Please try again.', 502);
}
