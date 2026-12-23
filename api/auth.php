<?php
header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

session_start();

$usersFile = __DIR__ . '/../data/users.json';
$dataDir = dirname($usersFile);
if (!is_dir($dataDir)) {
    mkdir($dataDir, 0755, true);
}

function loadUsers($usersFile) {
    if (!file_exists($usersFile)) {
        return [];
    }
    $data = file_get_contents($usersFile);
    $users = json_decode($data, true);
    return is_array($users) ? $users : [];
}

function saveUsers($usersFile, $users) {
    $tempFile = $usersFile . '.tmp';
    $json = json_encode($users, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR);
    if (file_put_contents($tempFile, $json) !== strlen($json) || !rename($tempFile, $usersFile)) {
        http_response_code(503);
        exit('{"error":"无法写入账号文件，请检查数据目录权限"}');
    }
}

function findUser($users, $username) {
    foreach ($users as $u) {
        if ($u['username'] === $username) return $u;
    }
    return null;
}

function hasUsers($usersFile) {
    return file_exists($usersFile) && count(loadUsers($usersFile)) > 0;
}

function validatePassword($password) {
    if (strlen($password) < 8) {
        return '密码长度至少为 8 位';
    }
    if (!preg_match('/[A-Za-z]/', $password) || !preg_match('/\d/', $password)) {
        return '密码必须同时包含字母和数字';
    }
    return null;
}

$action = $_GET['action'] ?? '';

if ($action === 'status') {
    if (!empty($_SESSION['user'])) {
        echo json_encode([
            'loggedIn' => true,
            'user' => [
                'id' => $_SESSION['user']['id'] ?? $_SESSION['user']['username'],
                'username' => $_SESSION['user']['username'],
                'role' => $_SESSION['user']['role']
            ]
        ]);
    } else {
        echo json_encode([
            'loggedIn' => false,
            'setupRequired' => !hasUsers($usersFile)
        ]);
    }
    exit;
}

if ($action === 'setup') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        http_response_code(405);
        echo json_encode(['error' => 'Method not allowed']);
        exit;
    }

    // setup 只能在没有任何用户时调用，用于创建第一个管理员
    $setupLock = fopen($usersFile.'.lock', 'c');
    if (!$setupLock || !flock($setupLock, LOCK_EX)) {
        http_response_code(503);
        exit;
    }
    if (is_file($usersFile)) {
        http_response_code(403);
        echo json_encode(['error' => '系统已初始化，请使用登录']);
        exit;
    }

    $input = json_decode(file_get_contents('php://input'), true);
    $username = trim($input['username'] ?? '');
    $password = $input['password'] ?? '';

    if (!$username || !$password) {
        http_response_code(400);
        echo json_encode(['error' => '用户名和密码不能为空']);
        exit;
    }

    if (strlen($username) < 2 || strlen($username) > 32) {
        http_response_code(400);
        echo json_encode(['error' => '用户名长度应为 2-32 个字符']);
        exit;
    }

    $pwdError = validatePassword($password);
    if ($pwdError) {
        http_response_code(400);
        echo json_encode(['error' => $pwdError]);
        exit;
    }

    $users = [
        [
            'username' => $username,
            'passwordHash' => password_hash($password, PASSWORD_BCRYPT),
            'role' => 'admin',
            'createdAt' => date('c')
        ]
    ];
    saveUsers($usersFile, $users);

    session_regenerate_id(true);
    $_SESSION['user'] = [
        'id' => $username,
        'username' => $username,
        'role' => 'admin'
    ];

    echo json_encode([
        'success' => true,
        'user' => [
            'id' => $username,
            'username' => $username,
            'role' => 'admin'
        ]
    ]);
    exit;
}

if ($action === 'login') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        http_response_code(405);
        echo json_encode(['error' => 'Method not allowed']);
        exit;
    }
    $input = json_decode(file_get_contents('php://input'), true);
    $username = trim($input['username'] ?? '');
    $password = $input['password'] ?? '';

    if (!$username || !$password) {
        http_response_code(400);
        echo json_encode(['error' => '用户名和密码不能为空']);
        exit;
    }

    if (!hasUsers($usersFile)) {
        http_response_code(403);
        echo json_encode(['error' => '系统尚未初始化，请先设置管理员账号', 'setupRequired' => true]);
        exit;
    }

    $users = loadUsers($usersFile);
    $user = findUser($users, $username);

    if (!$user || !password_verify($password, $user['passwordHash'])) {
        http_response_code(401);
        echo json_encode(['error' => '用户名或密码错误']);
        exit;
    }

    session_regenerate_id(true);
    $_SESSION['user'] = [
        'id' => $user['username'],
        'username' => $user['username'],
        'role' => $user['role']
    ];

    echo json_encode([
        'success' => true,
        'user' => [
            'id' => $user['username'],
            'username' => $user['username'],
            'role' => $user['role']
        ]
    ]);
    exit;
}

if ($action === 'logout') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        http_response_code(405);
        echo json_encode(['error' => 'Method not allowed']);
        exit;
    }
    $_SESSION = [];
    if (ini_get('session.use_cookies')) {
        $params = session_get_cookie_params();
        setcookie(session_name(), '', time() - 42000,
            $params['path'], $params['domain'],
            $params['secure'], $params['httponly']
        );
    }
    session_destroy();
    echo json_encode(['success' => true]);
    exit;
}

if ($action === 'create-user') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        http_response_code(405);
        echo json_encode(['error' => 'Method not allowed']);
        exit;
    }

    // 校验管理员权限
    if (empty($_SESSION['user']) || $_SESSION['user']['role'] !== 'admin') {
        http_response_code(403);
        echo json_encode(['error' => '无权限']);
        exit;
    }

    $input = json_decode(file_get_contents('php://input'), true);
    $username = trim($input['username'] ?? '');
    $password = $input['password'] ?? '';

    if (!$username || !$password) {
        http_response_code(400);
        echo json_encode(['error' => '用户名和密码不能为空']);
        exit;
    }

    if (strlen($username) < 2 || strlen($username) > 32) {
        http_response_code(400);
        echo json_encode(['error' => '用户名长度应为 2-32 个字符']);
        exit;
    }

    if ($error = validatePassword($password)) {
        http_response_code(400);
        echo json_encode(['error' => $error]);
        exit;
    }

    $users = loadUsers($usersFile);
    if (findUser($users, $username)) {
        http_response_code(409);
        echo json_encode(['error' => '用户名已存在']);
        exit;
    }

    $users[] = [
        'username' => $username,
        'passwordHash' => password_hash($password, PASSWORD_BCRYPT),
        'role' => 'user',
        'createdBy' => $_SESSION['user']['username'],
        'createdAt' => date('c')
    ];

    saveUsers($usersFile, $users);
    echo json_encode(['success' => true]);
    exit;
}

if ($action === 'list-users') {
    if (empty($_SESSION['user']) || $_SESSION['user']['role'] !== 'admin') {
        http_response_code(403);
        echo json_encode(['error' => '无权限']);
        exit;
    }

    $users = loadUsers($usersFile);
    $safeUsers = array_map(function ($u) {
        return [
            'username' => $u['username'],
            'role' => $u['role'],
            'createdBy' => $u['createdBy'] ?? null,
            'createdAt' => $u['createdAt'] ?? null
        ];
    }, $users);

    echo json_encode(['users' => $safeUsers]);
    exit;
}

http_response_code(400);
echo json_encode(['error' => '未知操作']);
