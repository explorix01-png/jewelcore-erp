<?php
/**
 * JewelX — subdomain bridge (jewelx.explorixsolutions.in → JewelX Node app).
 * mPanel only proxies the PRIMARY website to the Node.js app, and a subdomain cannot be primary.
 * This file forwards every request for the subdomain to the Node app running in the same container
 * (127.0.0.1:3000) and streams the response back unchanged. No business logic lives here.
 */
declare(strict_types=1);

const UPSTREAM = 'http://127.0.0.1:3001'; // JewelX APP_PORT
const TIMEOUT_SECONDS = 120;
const SKIP_REQUEST_HEADERS = ['host', 'connection', 'content-length', 'expect', 'transfer-encoding', 'keep-alive', 'proxy-connection', 'upgrade'];
const SKIP_RESPONSE_HEADERS = ['transfer-encoding', 'connection', 'keep-alive', 'content-length'];

function request_headers(): array
{
    if (function_exists('getallheaders')) {
        return getallheaders() ?: [];
    }
    $headers = [];
    foreach ($_SERVER as $key => $value) {
        if (str_starts_with($key, 'HTTP_')) {
            $headers[str_replace('_', '-', substr($key, 5))] = $value;
        }
    }
    return $headers;
}

function forward_headers(): array
{
    $out = [];
    foreach (request_headers() as $name => $value) {
        $lower = strtolower((string) $name);
        if (in_array($lower, SKIP_REQUEST_HEADERS, true) || str_starts_with($lower, 'x-forwarded-')) {
            continue;
        }
        $out[] = $name . ': ' . $value;
    }
    if (empty(array_filter($out, fn ($h) => stripos($h, 'authorization:') === 0)) && !empty($_SERVER['HTTP_AUTHORIZATION'])) {
        $out[] = 'Authorization: ' . $_SERVER['HTTP_AUTHORIZATION'];
    }
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
    $out[] = 'X-Forwarded-For: ' . ($_SERVER['REMOTE_ADDR'] ?? '');
    $out[] = 'X-Forwarded-Proto: ' . ($https ? 'https' : 'http');
    $out[] = 'X-Forwarded-Host: ' . ($_SERVER['HTTP_HOST'] ?? '');
    $out[] = 'Expect:';
    return $out;
}

$ch = curl_init(UPSTREAM . ($_SERVER['REQUEST_URI'] ?? '/'));
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
curl_setopt_array($ch, [
    CURLOPT_CUSTOMREQUEST => $method,
    CURLOPT_HTTPHEADER => forward_headers(),
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HEADER => false,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_CONNECTTIMEOUT => 5,
    CURLOPT_TIMEOUT => TIMEOUT_SECONDS,
    CURLOPT_HEADERFUNCTION => static function ($curl, string $line): int {
        $trimmed = trim($line);
        if ($trimmed === '' || str_starts_with($trimmed, 'HTTP/')) {
            return strlen($line);
        }
        [$name] = explode(':', $trimmed, 2);
        if (!in_array(strtolower($name), SKIP_RESPONSE_HEADERS, true)) {
            header($trimmed, false);
        }
        return strlen($line);
    },
]);
if (!in_array($method, ['GET', 'HEAD'], true)) {
    curl_setopt($ch, CURLOPT_POSTFIELDS, file_get_contents('php://input'));
}
if ($method === 'HEAD') {
    curl_setopt($ch, CURLOPT_NOBODY, true);
}

$body = curl_exec($ch);
if ($body === false) {
    http_response_code(502);
    header('Content-Type: application/json');
    header('Retry-After: 5');
    echo json_encode(['error' => 'JewelX is starting or unavailable. Please retry in a few seconds.', 'code' => 'UPSTREAM_UNAVAILABLE']);
    curl_close($ch);
    exit;
}
http_response_code((int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE));
curl_close($ch);
echo $body;
