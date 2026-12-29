#!/bin/sh
# 無視窗跑 Godot 測試：godot-test.sh <專案資料夾> [測試腳本，預設 res://tests/run.gd]
# Godot 碰到 SCRIPT ERROR 還是會用 0 結束，所以要看輸出；測試腳本最後要印「tests 數量」，沒印（當掉、卡住）就算沒過
P="$1"; S="${2:-res://tests/run.gd}"
for G in "$OFFICE_GODOT" "$HOME/Applications/Godot.app/Contents/MacOS/Godot" /Applications/Godot.app/Contents/MacOS/Godot "$(command -v godot)"; do [ -n "$G" ] && [ -x "$G" ] && break; done
[ -n "$G" ] && [ -x "$G" ] || { echo "找不到 Godot"; exit 3; }
# Godot 會在家目錄寫設定，沙盒裡家目錄和暫存資料夾都可能寫不進去：放專案的 .godot/（不會進 git）
W="$(cd "$P" && pwd)/.godot/office" && mkdir -p "$W" || exit 1
HOME="$W/home"; export HOME; mkdir -p "$HOME"
"$G" --headless --path "$P" --import > /dev/null 2>&1
# 腳本一出錯 Godot 就不會自己結束：看到錯誤再等 2 秒就關掉；最久 8 分鐘（後端上限 10 分鐘）
L=$(mktemp "$W/out.XXXXXX") || exit 1
trap 'kill "$PID" 2>/dev/null; rm -f "$L"' EXIT
"$G" --headless --path "$P" -s "$S" > "$L" 2>&1 & PID=$!
T=0
while kill -0 "$PID" 2>/dev/null; do
  sleep 1; T=$((T+1))
  if grep -q 'SCRIPT ERROR\|Parse Error' "$L" || [ $T -ge 480 ]; then
    sleep 2; kill "$PID" 2>/dev/null && { [ $T -ge 480 ] && echo "測試跑超過 8 分鐘"; }
    break
  fi
done
wait "$PID" 2>/dev/null; C=$?
O=$(cat "$L")
printf '%s\n' "$O" | grep -v 'get_system_ca_certificates\|ret != noErr'
printf '%s\n' "$O" | grep -q 'SCRIPT ERROR\|Parse Error\|Failed to load script\|Failed loading resource' && { echo "有腳本錯誤"; exit 1; }
[ $C -eq 0 ] || { echo "Godot 用 $C 結束"; exit 1; }
printf '%s\n' "$O" | grep -Eq '^tests [1-9][0-9]*' || { echo "沒有看到「tests 數量」，測試沒有跑完"; exit 1; }
