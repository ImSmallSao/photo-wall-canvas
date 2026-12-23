<?php
header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

session_start();
if (empty($_SESSION['user'])) {
    http_response_code(401);
    echo json_encode(['error' => 'Unauthorized']);
    exit;
}

$locksFile = __DIR__ . '/../data/locks.json';
$lockTimeoutMinutes = 30;

function readLocks($locksFile) {
    if (file_exists($locksFile)) {
        $content = file_get_contents($locksFile);
        if ($content !== false && $content !== '') {
            $data = json_decode($content, true);
            if ($data !== null) {
                return $data;
            }
        }
    }
    return [];
}

function writeLocks($locksFile, $locks) {
    $dataDir = dirname($locksFile);
    if (!is_dir($dataDir)) {
        mkdir($dataDir, 0755, true);
    }
    $tempFile = $locksFile . '.tmp';
    $fp = fopen($tempFile, 'c');
    if (!$fp) {
        return false;
    }
    if (!flock($fp, LOCK_EX)) {
        fclose($fp);
        return false;
    }
    ftruncate($fp, 0);
    fwrite($fp, json_encode($locks, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT));
    fflush($fp);
    flock($fp, LOCK_UN);
    fclose($fp);
    rename($tempFile, $locksFile);
    return true;
}

function cleanExpiredLocks(&$locks, $timeoutMinutes) {
    $now = time();
    foreach ($locks as $wallId => $lock) {
        if (isset($lock['expiresAt'])) {
            $expires = strtotime($lock['expiresAt']);
            if ($expires !== false && $expires < $now) {
                unset($locks[$wallId]);
            }
        }
    }
}

$user = $_SESSION['user'];
$userId = $user['id'] ?? $user['username'] ?? 'unknown';
$username = $user['username'] ?? $user['name'] ?? '未知用户';

// GET - 查询锁状态
if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $wallId = $_GET['wallId'] ?? null;
    $locks = readLocks($locksFile);
    cleanExpiredLocks($locks, $lockTimeoutMinutes);

    if ($wallId !== null) {
        $lock = $locks[$wallId] ?? null;
        echo json_encode([
            'locked' => $lock !== null,
            'lock' => $lock,
            'canEdit' => $lock === null || ($lock['userId'] ?? null) === $userId
        ], JSON_UNESCAPED_UNICODE);
        exit;
    }

    echo json_encode(['locks' => $locks], JSON_UNESCAPED_UNICODE);
    exit;
}

// POST - 操作锁（acquire / renew / release）
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $input = file_get_contents('php://input');
    $data = json_decode($input, true);

    if ($data === null) {
        http_response_code(400);
        echo json_encode(['error' => 'Invalid JSON']);
        exit;
    }

    $wallId = $data['wallId'] ?? null;
    $action = $data['action'] ?? null;

    if (!$wallId || !$action) {
        http_response_code(400);
        echo json_encode(['error' => 'Missing wallId or action']);
        exit;
    }

    $locks = readLocks($locksFile);
    cleanExpiredLocks($locks, $lockTimeoutMinutes);
    $existingLock = $locks[$wallId] ?? null;

    switch ($action) {
        case 'acquire':
            // 如果已被自己锁定，视为成功（续期）
            if ($existingLock !== null && ($existingLock['userId'] ?? null) === $userId) {
                $locks[$wallId] = [
                    'userId' => $userId,
                    'username' => $username,
                    'lockedAt' => date('c'),
                    'expiresAt' => date('c', strtotime("+{$lockTimeoutMinutes} minutes"))
                ];
                writeLocks($locksFile, $locks);
                echo json_encode(['success' => true, 'lock' => $locks[$wallId]], JSON_UNESCAPED_UNICODE);
                exit;
            }

            // 如果已被他人锁定，返回失败
            if ($existingLock !== null) {
                echo json_encode([
                    'success' => false,
                    'lockedBy' => $existingLock['username'] ?? '其他用户',
                    'lock' => $existingLock
                ], JSON_UNESCAPED_UNICODE);
                exit;
            }

            // 加锁成功
            $locks[$wallId] = [
                'userId' => $userId,
                'username' => $username,
                'lockedAt' => date('c'),
                'expiresAt' => date('c', strtotime("+{$lockTimeoutMinutes} minutes"))
            ];
            writeLocks($locksFile, $locks);
            echo json_encode(['success' => true, 'lock' => $locks[$wallId]], JSON_UNESCAPED_UNICODE);
            exit;

        case 'renew':
            // 只能续期自己持有的锁
            if ($existingLock === null) {
                echo json_encode(['success' => false, 'error' => 'Lock not found'], JSON_UNESCAPED_UNICODE);
                exit;
            }
            if (($existingLock['userId'] ?? null) !== $userId) {
                echo json_encode(['success' => false, 'error' => 'Lock owned by another user'], JSON_UNESCAPED_UNICODE);
                exit;
            }
            $locks[$wallId] = [
                'userId' => $userId,
                'username' => $username,
                'lockedAt' => $existingLock['lockedAt'],
                'expiresAt' => date('c', strtotime("+{$lockTimeoutMinutes} minutes"))
            ];
            writeLocks($locksFile, $locks);
            echo json_encode(['success' => true, 'lock' => $locks[$wallId]], JSON_UNESCAPED_UNICODE);
            exit;

        case 'release':
            // 只能释放自己持有的锁（管理员可以释放任何锁，这里简化）
            if ($existingLock !== null && ($existingLock['userId'] ?? null) === $userId) {
                unset($locks[$wallId]);
                writeLocks($locksFile, $locks);
            }
            echo json_encode(['success' => true], JSON_UNESCAPED_UNICODE);
            exit;

        default:
            http_response_code(400);
            echo json_encode(['error' => 'Invalid action'], JSON_UNESCAPED_UNICODE);
            exit;
    }
}

http_response_code(405);
echo json_encode(['error' => 'Method not allowed']);
