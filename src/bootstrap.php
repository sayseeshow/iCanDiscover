<?php

declare(strict_types=1);

if (defined('ICANDISCOVER_BOOTSTRAPPED')) {
    return;
}
define('ICANDISCOVER_BOOTSTRAPPED', true);
define('ICANDISCOVER_ROOT', dirname(__DIR__));

date_default_timezone_set('UTC');

if (PHP_SAPI !== 'cli') {
    ini_set('display_errors', '0');
    ini_set('log_errors', '1');
}

spl_autoload_register(static function (string $class): void {
    $prefix = 'App\\';
    if (!str_starts_with($class, $prefix)) {
        return;
    }
    $relative = substr($class, strlen($prefix));
    $file = __DIR__ . '/' . str_replace('\\', '/', $relative) . '.php';
    if (is_file($file)) {
        require_once $file;
    }
});
