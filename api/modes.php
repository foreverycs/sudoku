<?php
// 经典关卡编号保持不变，小棋盘使用独立编号段，无需迁移既有数据。
function sudoku_mode($level) {
    $level = (int)$level;
    if ($level >= 1 && $level <= 100) return array('size' => 9, 'offset' => 0);
    if ($level >= 101 && $level <= 200) return array('size' => 4, 'offset' => 100);
    if ($level >= 201 && $level <= 300) return array('size' => 6, 'offset' => 200);
    return false;
}

function sudoku_request_offset() {
    $size = isset($_GET['size']) ? (int)$_GET['size'] : 9;
    return $size === 4 ? 100 : ($size === 6 ? 200 : 0);
}

function sudoku_cells_valid($cells, $level) {
    $mode = sudoku_mode($level);
    return $mode && is_string($cells) && strlen($cells) === $mode['size'] * $mode['size']
        && preg_match('/^[0-' . $mode['size'] . ']+$/D', $cells);
}

function sudoku_notes_valid($notes, $level) {
    $mode = sudoku_mode($level);
    if (!$mode || !is_array($notes)) return false;
    $count = 0;
    foreach ($notes as $key => $values) {
        if (!preg_match('/^(0|[1-9][0-9]*)$/D', (string)$key) || (int)$key >= $mode['size'] * $mode['size'] || !is_array($values)) return false;
        foreach ($values as $value) if (!is_numeric($value) || (float)$value != (int)$value || (int)$value < 1 || (int)$value > $mode['size']) return false;
        $count += count($values);
    }
    return $count <= 500;
}

function sudoku_answer($level) {
    if (!sudoku_mode($level)) return null;
    if ($level <= 100) { $answers = load_sudoku_answers(); return isset($answers[$level - 1]) ? $answers[$level - 1] : null; }
    static $small = null;
    if ($small === null) $small = require __DIR__ . '/sudoku-mode-answers.php';
    return isset($small[$level]) ? $small[$level] : null;
}
