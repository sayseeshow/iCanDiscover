<?php

declare(strict_types=1);

namespace App\Controller;

use App\Http\Request;
use App\Http\Response;
use App\Security\AuthService;

final class AuthController
{
    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function start(Request $request, array $tenant, array $params): never
    {
        if (!AuthService::isGoogleSignInEnabled()) {
            Response::error('NOT_FOUND', 'Google Sign-In is not enabled on this server.', 404);
        }

        $guestId = isset($request->query['guestSessionId']) ? trim((string) $request->query['guestSessionId']) : null;
        if ($guestId !== null && preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i', $guestId) !== 1) {
            $guestId = null;
        }

        $url = AuthService::buildGoogleAuthUrl($guestId);
        Response::redirect($url, 302);
    }

    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function callback(Request $request, array $tenant, array $params): never
    {
        if (!AuthService::isGoogleSignInEnabled()) {
            Response::error('NOT_FOUND', 'Google Sign-In is not enabled.', 404);
        }

        $code = trim((string) ($request->query['code'] ?? ''));
        $state = trim((string) ($request->query['state'] ?? ''));
        if ($code === '' || $state === '') {
            Response::redirect('/?auth=error', 302);
        }

        try {
            $result = AuthService::handleGoogleCallback($code, $state);
            AuthService::setSessionCookie($result['cookieValue']);
            // Strictly locked redirect to '/' (zero open redirect)
            Response::redirect('/', 302);
        } catch (\Throwable) {
            Response::redirect('/?auth=error', 302);
        }
    }

    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function logout(Request $request, array $tenant, array $params): never
    {
        AuthService::clearSessionCookie();
        Response::json(['loggedOut' => true]);
    }
}
