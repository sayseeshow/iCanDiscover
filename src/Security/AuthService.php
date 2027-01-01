<?php

declare(strict_types=1);

namespace App\Security;

use App\Config\Env;
use App\Database\Connection;
use App\Http\Request;
use App\Support\LogRedactor;

/**
 * Handles guest sessions, HMAC-signed session cookies, and native PHP
 * Google OAuth 2.0 Authorization Code + PKCE with RS256 JWKS verification via ext-openssl.
 */
final class AuthService
{
    private const SESSION_COOKIE = 'icd_session';
    private const SESSION_TTL = 2592000; // 30 days
    private const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

    /**
     * @return array{userId: ?string, guestSessionId: ?string, tenantKey: string, user: ?array<string, mixed>}
     */
    public static function resolveTenant(Request $request): array
    {
        $cookieToken = $request->cookies[self::SESSION_COOKIE] ?? null;
        if (is_string($cookieToken) && $cookieToken !== '') {
            $claims = self::verifySignedToken($cookieToken, 'session');
            if ($claims !== null && !empty($claims['uid'])) {
                $user = self::findUserById((string) $claims['uid']);
                if ($user !== null) {
                    return [
                        'userId' => (string) $user['id'],
                        'guestSessionId' => $request->guestSessionId(),
                        'tenantKey' => 'user:' . $user['id'],
                        'user' => $user,
                    ];
                }
            }
        }

        $guestId = $request->guestSessionId();
        return [
            'userId' => null,
            'guestSessionId' => $guestId,
            'tenantKey' => $guestId !== null ? 'guest:' . $guestId : 'anon:' . $request->clientIp(),
            'user' => null,
        ];
    }

    /**
     * @return array<string, mixed>|null
     */
    public static function findUserById(string $id): ?array
    {
        $pdo = Connection::get();
        $stmt = $pdo->prepare('SELECT id, email, name, avatar_url FROM users WHERE id = ? LIMIT 1');
        $stmt->execute([$id]);
        $row = $stmt->fetch();
        return is_array($row) ? $row : null;
    }

    public static function isGoogleSignInEnabled(): bool
    {
        return Env::get('GOOGLE_CLIENT_ID') !== null && Env::get('GOOGLE_CLIENT_SECRET') !== null;
    }

    public static function buildGoogleAuthUrl(?string $guestSessionId): string
    {
        $clientId = Env::get('GOOGLE_CLIENT_ID');
        if ($clientId === null) {
            throw new \RuntimeException('Google Sign-In is not configured.');
        }

        $codeVerifier = self::base64UrlEncode(random_bytes(32));
        $codeChallenge = self::base64UrlEncode(hash('sha256', $codeVerifier, true));
        $nonce = bin2hex(random_bytes(16));

        $statePayload = [
            'typ' => 'oauth_state',
            'cv' => $codeVerifier,
            'nonce' => $nonce,
            'guest' => $guestSessionId,
            'exp' => time() + 600,
        ];
        $state = self::createSignedToken($statePayload);

        $redirectUri = Env::appUrl() . '/api/auth/google/callback';
        $params = [
            'client_id' => $clientId,
            'redirect_uri' => $redirectUri,
            'response_type' => 'code',
            'scope' => 'openid email profile',
            'state' => $state,
            'code_challenge' => $codeChallenge,
            'code_challenge_method' => 'S256',
            'nonce' => $nonce,
            'access_type' => 'online',
            'prompt' => 'select_account',
        ];

        return 'https://accounts.google.com/o/oauth2/v2/auth?' . http_build_query($params, '', '&', PHP_QUERY_RFC3986);
    }

    /**
     * @return array{userId: string, email: string, name: ?string, avatarUrl: ?string, cookieValue: string}
     */
    public static function handleGoogleCallback(string $code, string $state): array
    {
        $stateClaims = self::verifySignedToken($state, 'oauth_state');
        if ($stateClaims === null || empty($stateClaims['cv']) || empty($stateClaims['nonce'])) {
            throw new \RuntimeException('Invalid or expired OAuth state.');
        }

        $clientId = (string) Env::get('GOOGLE_CLIENT_ID', '');
        $clientSecret = (string) Env::get('GOOGLE_CLIENT_SECRET', '');
        if ($clientId === '' || $clientSecret === '') {
            throw new \RuntimeException('Google OAuth credentials are not configured.');
        }

        $tokenResponse = self::exchangeCodeForTokens(
            $code,
            (string) $stateClaims['cv'],
            $clientId,
            $clientSecret,
            Env::appUrl() . '/api/auth/google/callback'
        );

        $idToken = (string) ($tokenResponse['id_token'] ?? '');
        if ($idToken === '') {
            throw new \RuntimeException('Missing ID token in Google OAuth response.');
        }

        $idClaims = self::verifyGoogleIdToken($idToken, $clientId, (string) $stateClaims['nonce']);

        $userId = (string) $idClaims['sub'];
        $email = (string) $idClaims['email'];
        $name = isset($idClaims['name']) ? (string) $idClaims['name'] : null;
        $avatarUrl = isset($idClaims['picture']) ? (string) $idClaims['picture'] : null;
        $guestSessionId = isset($stateClaims['guest']) && is_string($stateClaims['guest']) ? $stateClaims['guest'] : null;

        self::upsertUserAndMergeGuest($userId, $email, $name, $avatarUrl, $guestSessionId);

        $cookieValue = self::createSignedToken([
            'typ' => 'session',
            'uid' => $userId,
            'exp' => time() + self::SESSION_TTL,
        ]);

        return [
            'userId' => $userId,
            'email' => $email,
            'name' => $name,
            'avatarUrl' => $avatarUrl,
            'cookieValue' => $cookieValue,
        ];
    }

    public static function upsertUserAndMergeGuest(
        string $userId,
        string $email,
        ?string $name,
        ?string $avatarUrl,
        ?string $guestSessionId
    ): void {
        $pdo = Connection::get();
        $driver = Connection::driver();

        $pdo->beginTransaction();
        try {
            if ($driver === 'mysql') {
                $stmt = $pdo->prepare(
                    'INSERT INTO users (id, email, name, avatar_url, created_at, last_login_at)
                     VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                     ON DUPLICATE KEY UPDATE
                       email = VALUES(email),
                       name = VALUES(name),
                       avatar_url = VALUES(avatar_url),
                       last_login_at = CURRENT_TIMESTAMP'
                );
                $stmt->execute([$userId, $email, $name, $avatarUrl]);
            } else {
                $stmt = $pdo->prepare(
                    'INSERT INTO users (id, email, name, avatar_url, created_at, last_login_at)
                     VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                     ON CONFLICT(id) DO UPDATE SET
                       email = excluded.email,
                       name = excluded.name,
                       avatar_url = excluded.avatar_url,
                       last_login_at = CURRENT_TIMESTAMP'
                );
                $stmt->execute([$userId, $email, $name, $avatarUrl]);
            }

            if ($guestSessionId !== null && preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i', $guestSessionId) === 1) {
                $merge = $pdo->prepare(
                    'UPDATE roadmaps
                     SET user_id = ?, updated_at = CURRENT_TIMESTAMP
                     WHERE guest_session_id = ? AND user_id IS NULL'
                );
                $merge->execute([$userId, strtolower($guestSessionId)]);
            }

            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function setSessionCookie(string $cookieValue): void
    {
        if (headers_sent()) {
            return;
        }
        $isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
            || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https')
            || Env::isProduction();

        setcookie(self::SESSION_COOKIE, $cookieValue, [
            'expires' => time() + self::SESSION_TTL,
            'path' => '/',
            'secure' => $isHttps,
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
    }

    public static function clearSessionCookie(): void
    {
        if (headers_sent()) {
            return;
        }
        $isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
            || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https')
            || Env::isProduction();

        setcookie(self::SESSION_COOKIE, '', [
            'expires' => time() - 3600,
            'path' => '/',
            'secure' => $isHttps,
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
    }

    /**
     * @param array<string, mixed> $payload
     */
    public static function createSignedToken(array $payload): string
    {
        $json = json_encode($payload, JSON_UNESCAPED_SLASHES);
        if (!is_string($json)) {
            throw new \RuntimeException('Failed to encode token payload.');
        }
        $body = self::base64UrlEncode($json);
        $sig = self::base64UrlEncode(hash_hmac('sha256', $body, Env::sessionSecret(), true));
        return $body . '.' . $sig;
    }

    /**
     * @return array<string, mixed>|null
     */
    public static function verifySignedToken(string $token, string $expectedType): ?array
    {
        $parts = explode('.', $token);
        if (count($parts) !== 2) {
            return null;
        }
        [$body, $sig] = $parts;
        $expectedSig = self::base64UrlEncode(hash_hmac('sha256', $body, Env::sessionSecret(), true));
        if (!hash_equals($expectedSig, $sig)) {
            return null;
        }
        $decoded = self::base64UrlDecode($body);
        if ($decoded === null) {
            return null;
        }
        $data = json_decode($decoded, true);
        if (!is_array($data)) {
            return null;
        }
        if (($data['typ'] ?? null) !== $expectedType) {
            return null;
        }
        if (!isset($data['exp']) || !is_int($data['exp']) || $data['exp'] < time()) {
            return null;
        }
        return $data;
    }

    /**
     * @return array<string, mixed>
     */
    private static function exchangeCodeForTokens(
        string $code,
        string $codeVerifier,
        string $clientId,
        #[\SensitiveParameter] string $clientSecret,
        string $redirectUri
    ): array {
        $ch = curl_init('https://oauth2.googleapis.com/token');
        if ($ch === false) {
            throw new \RuntimeException('Unable to initialize HTTP client for OAuth exchange.');
        }
        $postFields = http_build_query([
            'code' => $code,
            'client_id' => $clientId,
            'client_secret' => $clientSecret,
            'redirect_uri' => $redirectUri,
            'grant_type' => 'authorization_code',
            'code_verifier' => $codeVerifier,
        ]);

        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $postFields,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 15,
            CURLOPT_VERBOSE => false,
            CURLOPT_HTTPHEADER => ['Content-Type: application/x-www-form-urlencoded'],
        ]);

        $raw = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err = curl_error($ch);
        unset($ch);

        if (!is_string($raw) || $status < 200 || $status >= 300) {
            throw new \RuntimeException('Google OAuth token exchange failed: ' . LogRedactor::redact($err ?: 'HTTP ' . $status));
        }

        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) {
            throw new \RuntimeException('Invalid JSON from Google OAuth token endpoint.');
        }
        return $decoded;
    }

    /**
     * Verifies a Google RS256 ID Token against Google's JWKS using ext-openssl.
     *
     * @return array<string, mixed>
     */
    public static function verifyGoogleIdToken(
        string $jwt,
        string $expectedAudience,
        ?string $expectedNonce = null,
        ?array $jwksOverride = null
    ): array {
        $segments = explode('.', $jwt);
        if (count($segments) !== 3) {
            throw new \RuntimeException('Malformed ID token.');
        }
        [$hB64, $pB64, $sB64] = $segments;

        $headerJson = self::base64UrlDecode($hB64);
        $payloadJson = self::base64UrlDecode($pB64);
        $signature = self::base64UrlDecode($sB64);
        if ($headerJson === null || $payloadJson === null || $signature === null) {
            throw new \RuntimeException('Invalid ID token encoding.');
        }

        $header = json_decode($headerJson, true);
        $claims = json_decode($payloadJson, true);
        if (!is_array($header) || !is_array($claims)) {
            throw new \RuntimeException('Invalid ID token JSON.');
        }

        if (($header['alg'] ?? '') !== 'RS256' || empty($header['kid'])) {
            throw new \RuntimeException('Unsupported ID token signature algorithm.');
        }

        $jwks = $jwksOverride ?? self::fetchGoogleJwks();
        $jwk = null;
        foreach ($jwks['keys'] ?? [] as $candidate) {
            if (is_array($candidate) && ($candidate['kid'] ?? null) === $header['kid']) {
                $jwk = $candidate;
                break;
            }
        }
        if ($jwk === null) {
            throw new \RuntimeException('Matching Google JWKS public key not found.');
        }

        $pem = self::jwkToPem($jwk);
        $pubKey = openssl_pkey_get_public($pem);
        if ($pubKey === false) {
            throw new \RuntimeException('Failed to load Google public key.');
        }

        $verified = openssl_verify($hB64 . '.' . $pB64, $signature, $pubKey, OPENSSL_ALGO_SHA256);
        if ($verified !== 1) {
            throw new \RuntimeException('ID token signature verification failed.');
        }

        $iss = (string) ($claims['iss'] ?? '');
        if (!in_array($iss, ['https://accounts.google.com', 'accounts.google.com'], true)) {
            throw new \RuntimeException('Invalid ID token issuer.');
        }
        if (($claims['aud'] ?? '') !== $expectedAudience) {
            throw new \RuntimeException('Invalid ID token audience.');
        }
        if (!isset($claims['exp']) || !is_numeric($claims['exp']) || (int) $claims['exp'] <= time()) {
            throw new \RuntimeException('ID token expired.');
        }
        if (($claims['email_verified'] ?? false) !== true) {
            throw new \RuntimeException('Google email is not verified.');
        }
        if ($expectedNonce !== null && ($claims['nonce'] ?? null) !== $expectedNonce) {
            throw new \RuntimeException('ID token nonce mismatch.');
        }
        if (empty($claims['sub']) || empty($claims['email'])) {
            throw new \RuntimeException('Missing subject or email claim.');
        }

        return $claims;
    }

    /**
     * @return array<string, mixed>
     */
    private static function fetchGoogleJwks(): array
    {
        $pdo = Connection::get();
        $stmt = $pdo->prepare('SELECT payload_json FROM system_cache WHERE cache_key = ? AND expires_at > CURRENT_TIMESTAMP LIMIT 1');
        $stmt->execute(['jwks:google']);
        $cached = $stmt->fetchColumn();
        if (is_string($cached) && $cached !== '') {
            $decoded = json_decode($cached, true);
            if (is_array($decoded) && !empty($decoded['keys'])) {
                return $decoded;
            }
        }

        $ch = curl_init(self::JWKS_URL);
        if ($ch === false) {
            throw new \RuntimeException('Unable to initialize HTTP client for JWKS.');
        }
        $responseHeaders = [];
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 10,
            CURLOPT_VERBOSE => false,
            CURLOPT_HEADERFUNCTION => static function ($ch, string $headerLine) use (&$responseHeaders): int {
                $parts = explode(':', $headerLine, 2);
                if (count($parts) === 2) {
                    $responseHeaders[strtolower(trim($parts[0]))] = trim($parts[1]);
                }
                return strlen($headerLine);
            },
        ]);

        $raw = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        unset($ch);

        if (!is_string($raw) || $status !== 200) {
            throw new \RuntimeException('Failed to fetch Google JWKS.');
        }
        $decoded = json_decode($raw, true);
        if (!is_array($decoded) || empty($decoded['keys'])) {
            throw new \RuntimeException('Invalid Google JWKS payload.');
        }

        $maxAge = 3600;
        if (isset($responseHeaders['cache-control']) && preg_match('/max-age=(\d+)/', $responseHeaders['cache-control'], $m) === 1) {
            $maxAge = max(300, min(86400, (int) $m[1]));
        }
        $expiresAt = gmdate('Y-m-d H:i:s', time() + $maxAge);

        if (Connection::driver() === 'mysql') {
            $ins = $pdo->prepare(
                'INSERT INTO system_cache (cache_key, payload_json, expires_at) VALUES (?, ?, ?)
                 ON DUPLICATE KEY UPDATE payload_json = VALUES(payload_json), expires_at = VALUES(expires_at)'
            );
            $ins->execute(['jwks:google', $raw, $expiresAt]);
        } else {
            $ins = $pdo->prepare(
                'INSERT INTO system_cache (cache_key, payload_json, expires_at) VALUES (?, ?, ?)
                 ON CONFLICT(cache_key) DO UPDATE SET payload_json = excluded.payload_json, expires_at = excluded.expires_at'
            );
            $ins->execute(['jwks:google', $raw, $expiresAt]);
        }

        return $decoded;
    }

    /**
     * Converts an RSA JWK (`n`, `e`) into PEM SubjectPublicKeyInfo for ext-openssl.
     *
     * @param array<string, mixed> $jwk
     */
    public static function jwkToPem(array $jwk): string
    {
        if (isset($jwk['x5c'][0]) && is_string($jwk['x5c'][0])) {
            return "-----BEGIN CERTIFICATE-----\n" . chunk_split($jwk['x5c'][0], 64, "\n") . "-----END CERTIFICATE-----\n";
        }
        $n = self::base64UrlDecode((string) ($jwk['n'] ?? ''));
        $e = self::base64UrlDecode((string) ($jwk['e'] ?? ''));
        if ($n === null || $e === null) {
            throw new \RuntimeException('Invalid RSA JWK parameters.');
        }

        $modulus = self::asn1Integer($n);
        $exponent = self::asn1Integer($e);
        $rsaPublicKey = self::asn1Sequence($modulus . $exponent);

        // rsaEncryption OID 1.2.840.113549.1.1.1 + NULL
        $algorithmIdentifier = self::asn1Sequence(
            "\x06\x09\x2a\x86\x48\x86\xf7\x0d\x01\x01\x01\x05\x00"
        );
        $bitString = "\x03" . self::asn1Length(strlen($rsaPublicKey) + 1) . "\x00" . $rsaPublicKey;
        $spki = self::asn1Sequence($algorithmIdentifier . $bitString);

        return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($spki), 64, "\n") . "-----END PUBLIC KEY-----\n";
    }

    private static function asn1Length(int $length): string
    {
        if ($length < 0x80) {
            return chr($length);
        }
        $temp = ltrim(pack('N', $length), "\x00");
        return chr(0x80 | strlen($temp)) . $temp;
    }

    private static function asn1Integer(string $bytes): string
    {
        if ($bytes === '' || (ord($bytes[0]) & 0x80) !== 0) {
            $bytes = "\x00" . $bytes;
        }
        return "\x02" . self::asn1Length(strlen($bytes)) . $bytes;
    }

    private static function asn1Sequence(string $content): string
    {
        return "\x30" . self::asn1Length(strlen($content)) . $content;
    }

    public static function base64UrlEncode(string $data): string
    {
        return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    }

    public static function base64UrlDecode(string $input): ?string
    {
        $remainder = strlen($input) % 4;
        if ($remainder > 0) {
            $input .= str_repeat('=', 4 - $remainder);
        }
        $decoded = base64_decode(strtr($input, '-_', '+/'), true);
        return $decoded === false ? null : $decoded;
    }

    public static function uuidV4(): string
    {
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
        $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);
        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($bytes), 4));
    }
}
