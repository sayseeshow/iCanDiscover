<?php

declare(strict_types=1);

namespace App\Controller;

use App\Config\Env;
use App\Database\Connection;
use App\Gemini\GeminiClient;
use App\Http\RateLimiter;
use App\Http\Request;
use App\Http\Response;
use App\Security\InputValidator;

final class VoiceController
{
    private const MAX_AUDIO_BYTES = 2097152; // 2 MB

    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function token(Request $request, array $tenant, array $params): never
    {
        if (Env::voiceMode() !== 'live') {
            Response::error('NOT_FOUND', 'Live voice mode is disabled.', 404);
        }

        RateLimiter::checkGeminiGeneration($tenant['tenantKey'], $request->clientIp());
        $token = GeminiClient::createEphemeralLiveToken();
        Response::json($token);
    }

    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function transcribe(Request $request, array $tenant, array $params): never
    {
        if (Env::voiceMode() !== 'standard') {
            Response::error('NOT_FOUND', 'Standard voice transcription is disabled.', 404);
        }

        $file = $request->files['audio'] ?? null;
        if (!is_array($file) || ($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            Response::error('INVALID_INPUT', 'Audio file is required.', 400);
        }
        $tmp = (string) ($file['tmp_name'] ?? '');
        $size = is_file($tmp) ? (int) filesize($tmp) : 0;
        if ($size <= 0 || $size > self::MAX_AUDIO_BYTES) {
            Response::error('INVALID_INPUT', 'Audio file exceeds 2 MB limit.', 400);
        }

        $finfo = new \finfo(FILEINFO_MIME_TYPE);
        $mime = (string) $finfo->file($tmp);
        $allowed = ['audio/webm', 'video/webm', 'audio/ogg', 'application/ogg', 'audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp4'];
        if (!in_array($mime, $allowed, true)) {
            Response::error('INVALID_INPUT', 'Unsupported audio format.', 400);
        }
        if ($mime === 'video/webm') {
            $mime = 'audio/webm';
        } elseif ($mime === 'application/ogg') {
            $mime = 'audio/ogg';
        }

        $bytes = file_get_contents($tmp);
        if (!is_string($bytes) || $bytes === '') {
            Response::error('INVALID_INPUT', 'Unable to read audio data.', 400);
        }

        $language = InputValidator::validateLanguage(isset($request->post['language']) ? (string) $request->post['language'] : null, 'en');
        RateLimiter::checkGeminiGeneration($tenant['tenantKey'], $request->clientIp());

        $res = GeminiClient::transcribeAudio($bytes, $mime, $language);
        Response::json($res);
    }

    /**
     * @param array<string, mixed> $tenant
     * @param array<string, string> $params
     */
    public static function tts(Request $request, array $tenant, array $params): never
    {
        if (Env::voiceMode() !== 'standard') {
            Response::error('NOT_FOUND', 'Standard voice TTS is disabled.', 404);
        }

        $body = $request->json();
        $text = InputValidator::validateBoundedText($body['text'] ?? '', 1500, 'text');
        $language = InputValidator::validateLanguage(isset($body['language']) ? (string) $body['language'] : null, 'en');

        $cacheKey = 'tts:' . hash('sha256', $language . '|' . $text);
        $pdo = Connection::get();

        $stmt = $pdo->prepare('SELECT payload_json FROM system_cache WHERE cache_key = ? AND expires_at > CURRENT_TIMESTAMP LIMIT 1');
        $stmt->execute([$cacheKey]);
        $cached = $stmt->fetchColumn();
        if (is_string($cached) && $cached !== '') {
            $dec = json_decode($cached, true);
            if (is_array($dec) && !empty($dec['b64']) && !empty($dec['mime'])) {
                $audio = base64_decode((string) $dec['b64'], true);
                if (is_string($audio) && $audio !== '') {
                    Response::binary($audio, (string) $dec['mime']);
                }
            }
        }

        RateLimiter::checkGeminiGeneration($tenant['tenantKey'], $request->clientIp());
        $synth = GeminiClient::synthesizeSpeech($text, $language);
        if ($synth === null) {
            Response::json(['fallback' => 'web_speech']);
        }

        $payloadJson = json_encode([
            'mime' => $synth['mimeType'],
            'b64' => base64_encode($synth['bytes']),
        ], JSON_UNESCAPED_SLASHES);
        $expiresAt = gmdate('Y-m-d H:i:s', time() + 86400);

        if (Connection::driver() === 'mysql') {
            $ins = $pdo->prepare(
                'INSERT INTO system_cache (cache_key, payload_json, expires_at) VALUES (?, ?, ?)
                 ON DUPLICATE KEY UPDATE payload_json = VALUES(payload_json), expires_at = VALUES(expires_at)'
            );
            $ins->execute([$cacheKey, $payloadJson, $expiresAt]);
        } else {
            $ins = $pdo->prepare(
                'INSERT INTO system_cache (cache_key, payload_json, expires_at) VALUES (?, ?, ?)
                 ON CONFLICT(cache_key) DO UPDATE SET payload_json = excluded.payload_json, expires_at = excluded.expires_at'
            );
            $ins->execute([$cacheKey, $payloadJson, $expiresAt]);
        }

        Response::binary($synth['bytes'], $synth['mimeType']);
    }
}
