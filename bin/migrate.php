#!/usr/bin/env php
<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/src/bootstrap.php';

use App\Database\Connection;

if (PHP_SAPI !== 'cli') {
    fwrite(STDERR, "CLI only.\n");
    exit(1);
}

$driver = Connection::driver();
$pdo = Connection::get();
Connection::runMigrations($pdo, $driver);

fwrite(STDOUT, "[OK] Migrations applied cleanly for driver: {$driver}\n");
