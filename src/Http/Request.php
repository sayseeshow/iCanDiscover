<?php

declare(strict_types=1);

namespace App\Http;

/**
 * Immutable representation of the incoming HTTP request.
 */
final class Request
{
    /** @var array<string, mixed>|null */
    private ?array $jsonBody = null;

    /**
     * @param array<string, string> $headers
     * @param array<string, mixed> $query
     * @param array<string, mixed> $post
     * @param array<string, mixed> $files
     * @param array<string, string> $cookies
     */
    public function __construct(
        public readonly string $method,
        public readonly string $path,
        public readonly array $headers,
        public readonly array $query,
        public readonly array $post,
        public readonly array $files,
        public readonly array $cookies,
        public readonly string $rawBody,
        public readonly string $remoteAddr
    ) {
    }

    public static function fromGlobals(): self
    {
        $method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
        $uri = (string) ($_SERVER['REQUEST_URI'] ?? '/');
        $path = (string) (parse_url($uri, PHP_URL_PATH) ?: '/');

        $headers = [];
        foreach ($_SERVER as $k => $v) {
            if (!is_string($v)) {
                continue;
            }
            if (str_starts_with($k, 'HTTP_')) {
                $name = strtolower(str_replace('_', '-', substr($k, 5)));
                $headers[$name] = $v;
            } elseif (in_array($k, ['CONTENT_TYPE', 'CONTENT_LENGTH'], true)) {
                $name = strtolower(str_replace('_', '-', $k));
                $headers[$name] = $v;
            }
        }

        $rawBody = '';
        $contentType = strtolower($headers['content-type'] ?? '');
        if ($method !== 'GET' && !str_starts_with($contentType, 'multipart/form-data')) {
            $input = file_get_contents('php://input');
            $rawBody = is_string($input) ? $input : '';
        }

        $remoteAddr = (string) ($_SERVER['REMOTE_ADDR'] ?? '127.0.0.1');

        return new self(
            $method,
            $path,
            $headers,
            $_GET,
            $_POST,
            $_FILES,
            $_COOKIE,
            $rawBody,
            $remoteAddr
        );
    }

    public function header(string $name, ?string $default = null): ?string
    {
        $key = strtolower($name);
        return $this->headers[$key] ?? $default;
    }

    /**
     * @return array<string, mixed>
     */
    public function json(): array
    {
        if ($this->jsonBody !== null) {
            return $this->jsonBody;
        }
        if (trim($this->rawBody) === '') {
            $this->jsonBody = [];
            return [];
        }
        $decoded = json_decode($this->rawBody, true);
        if (!is_array($decoded)) {
            $this->jsonBody = [];
            return [];
        }
        $this->jsonBody = $decoded;
        return $decoded;
    }

    public function wantsSse(): bool
    {
        $accept = strtolower((string) $this->header('accept', ''));
        return str_contains($accept, 'text/event-stream');
    }

    public function guestSessionId(): ?string
    {
        $id = trim((string) $this->header('x-guest-session-id', ''));
        if ($id === '') {
            return null;
        }
        if (preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i', $id) === 1) {
            return strtolower($id);
        }
        return null;
    }

    public function clientIp(): string
    {
        return $this->remoteAddr !== '' ? $this->remoteAddr : '127.0.0.1';
    }
}
