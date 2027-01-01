#!/usr/bin/env php
<?php

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    fwrite(STDERR, "CLI only.\n");
    exit(1);
}

$root = dirname(__DIR__);
$self = realpath(__FILE__);
$failures = [];

$patterns = [
    'Google API Key' => '/AIza[0-9A-Za-z_\-]{20,}/',
    'Google OAuth Client Secret' => '/GOCSPX-[0-9A-Za-z_\-]+/',
    'Hardcoded GEMINI_API_KEY assignment' => '/GEMINI_API_KEY\s*=\s*[\'"]?[A-Za-z0-9_\-]{12,}/',
    'Private PEM Key' => '/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/',
    'Embedded MySQL DSN Password' => '/mysql:\/\/[^:\s]+:[^@\s]+@/',
    'Private Hosting Path' => '#/home/clients/[a-f0-9]{16,}#',
    'Private Hosting Username' => '/hi5jsm_[a-z0-9_]+/i',
];

$it = new RecursiveIteratorIterator(
    new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS)
);

foreach ($it as $file) {
    /** @var SplFileInfo $file */
    $path = $file->getRealPath();
    if ($path === false) {
        continue;
    }
    $rel = str_replace('\\', '/', substr($path, strlen($root) + 1));

    if (str_starts_with($rel, '.git/')) {
        continue;
    }
    if ($rel === '.env' || str_starts_with($rel, '.env.')) {
        $failures[] = "Forbidden secret config file present: {$rel}";
        continue;
    }
    if ($self !== false && $path === $self) {
        continue;
    }
    // Skip binary extensions
    $ext = strtolower($file->getExtension());
    if (in_array($ext, ['png', 'jpg', 'jpeg', 'webp', 'gif', 'woff2', 'ico', 'pdf'], true)) {
        continue;
    }

    $content = @file_get_contents($path);
    if (!is_string($content) || $content === '') {
        continue;
    }

    foreach ($patterns as $label => $regex) {
        if (preg_match($regex, $content) === 1) {
            // Allow verify_no_secrets test fixture strings inside tests/ only if explicitly marked
            if (str_starts_with($rel, 'tests/') && str_contains($content, 'TEST_FIXTURE_REDACTED_CHECK')) {
                continue;
            }
            $failures[] = "{$label} detected in {$rel}";
        }
    }
}

if ($failures !== []) {
    foreach ($failures as $f) {
        fwrite(STDERR, "[SECRET SCAN FAIL] {$f}\n");
    }
    exit(1);
}

fwrite(STDOUT, "[OK] No secrets, credentials, or private hosting paths found in repository.\n");
exit(0);
