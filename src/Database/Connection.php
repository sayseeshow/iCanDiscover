<?php

declare(strict_types=1);

namespace App\Database;

use App\Config\Env;
use PDO;

/**
 * Dual-driver PDO manager (MySQL/MariaDB in production, SQLite for local dev/tests)
 * with native Single-Flight locking to coalesce identical cache misses.
 */
final class Connection
{
    private static ?PDO $pdo = null;
    private static string $driver = 'mysql';

    public static function get(): PDO
    {
        if (self::$pdo !== null) {
            return self::$pdo;
        }

        $driver = strtolower((string) Env::get('DB_DRIVER', 'mysql'));
        if ($driver === 'sqlite') {
            $path = (string) Env::get('DB_SQLITE_PATH', '/tmp/icandiscover.sqlite');
            $dir = dirname($path);
            if ($path !== ':memory:' && !is_dir($dir)) {
                @mkdir($dir, 0775, true);
            }
            $pdo = new PDO('sqlite:' . $path, null, null, [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES => false,
            ]);
            $pdo->exec('PRAGMA foreign_keys = ON;');
            if ($path !== ':memory:') {
                $pdo->exec('PRAGMA journal_mode = WAL;');
            }
            self::$pdo = $pdo;
            self::$driver = 'sqlite';
            return $pdo;
        }

        $host = (string) Env::get('DB_HOST', 'localhost');
        $port = Env::int('DB_PORT', 3306);
        $name = (string) Env::get('DB_NAME', 'icandiscover');
        $user = (string) Env::get('DB_USER', '');
        $pass = (string) Env::get('DB_PASS', '');

        $pdo = self::connectMysql($host, $port, $name, $user, $pass);
        self::$pdo = $pdo;
        self::$driver = 'mysql';
        return $pdo;
    }

    private static function connectMysql(
        string $host,
        int $port,
        string $name,
        #[\SensitiveParameter] string $user,
        #[\SensitiveParameter] string $pass
    ): PDO {
        $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', $host, $port, $name);
        return new PDO($dsn, $user, $pass, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
    }

    public static function driver(): string
    {
        if (self::$pdo === null) {
            $driver = strtolower((string) Env::get('DB_DRIVER', 'mysql'));
            return $driver === 'sqlite' ? 'sqlite' : 'mysql';
        }
        return self::$driver;
    }

    public static function setInstance(?PDO $pdo, string $driver = 'sqlite'): void
    {
        self::$pdo = $pdo;
        self::$driver = $driver === 'sqlite' ? 'sqlite' : 'mysql';
    }

    public static function reset(): void
    {
        self::$pdo = null;
    }

    /**
     * Single-flight lock around expensive Gemini generations on cache misses.
     *
     * @template T
     * @param callable():T $callback
     * @return T
     */
    public static function withSingleFlightLock(string $key, callable $callback): mixed
    {
        $pdo = self::get();
        $safeKey = 'icd_' . substr(hash('sha256', $key), 0, 48);

        if (self::driver() === 'mysql') {
            $stmt = $pdo->prepare('SELECT GET_LOCK(?, 10)');
            $stmt->execute([$safeKey]);
            try {
                return $callback();
            } finally {
                try {
                    $rel = $pdo->prepare('SELECT RELEASE_LOCK(?)');
                    $rel->execute([$safeKey]);
                } catch (\Throwable) {
                    // Best-effort release
                }
            }
        }

        $lockFile = rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . $safeKey . '.lock';
        $fp = @fopen($lockFile, 'c+');
        if ($fp === false) {
            return $callback();
        }
        try {
            @flock($fp, LOCK_EX);
            return $callback();
        } finally {
            @flock($fp, LOCK_UN);
            @fclose($fp);
        }
    }

    public static function runMigrations(PDO $pdo, string $driver): void
    {
        $dir = ICANDISCOVER_ROOT . '/migrations/' . ($driver === 'sqlite' ? 'sqlite' : 'mysql');
        if (!is_dir($dir)) {
            throw new \RuntimeException('Migrations directory missing for driver: ' . $driver);
        }
        $files = glob($dir . '/*.sql');
        if ($files === false) {
            return;
        }
        sort($files);
        foreach ($files as $file) {
            $sql = file_get_contents($file);
            if ($sql === false || trim($sql) === '') {
                continue;
            }
            if ($driver === 'sqlite') {
                $pdo->exec($sql);
            } else {
                // Strip full-line SQL comments before splitting statements cleanly for MySQL PDO
                $cleanSql = preg_replace('/^\s*--.*$/m', '', $sql) ?? $sql;
                $statements = array_filter(
                    array_map('trim', preg_split('/;\s*(?:\r?\n|$)/', $cleanSql) ?: []),
                    static fn(string $s): bool => $s !== ''
                );
                foreach ($statements as $statement) {
                    $pdo->exec($statement);
                }
            }
        }
    }
}
