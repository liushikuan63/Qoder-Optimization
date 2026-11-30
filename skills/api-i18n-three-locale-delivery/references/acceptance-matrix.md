# 15 项可失败验收矩阵

## 前置条件

```bash
BASE=http://<host>:<port>
TOKEN=<valid_token>
EXISTING_ID=<存在的业务ID>
NOT_EXIST_ID=<不存在的ID，触发错误消息>
```

## 矩阵

| # | 场景 | 命令 | 期望响应 | 判据 |
|---|---|---|---|---|
| 1 | 401 + `?lang=en_US` | `curl "$BASE/sys/user/info?lang=en_US"` | `{"code":401,"msg":"Unauthorized"}` | 英文 |
| 2 | 401 + `?lang=zh_CN` | `curl "$BASE/sys/user/info?lang=zh_CN"` | `{"code":401,"msg":"未授权"}` | 中文 |
| 3 | 401 + `?lang=am_ET` | `curl "$BASE/sys/user/info?lang=am_ET"` | `{"code":401,"msg":"Unauthorized"}` | 无该语包，落英文兜底 |
| 4 | 401 + 非法 `lang` | `curl "$BASE/sys/user/info?lang=bogus"` | `{"code":401,"msg":"Unauthorized"}` | 非法值不报错，落英文兜底 |
| 5 | 401 + `Accept-Language: en-US` | `curl -H "Accept-Language: en-US" "$BASE/sys/user/info"` | `{"code":401,"msg":"Unauthorized"}` | 英文 |
| 6 | 401 + `Accept-Language: zh-CN` | `curl -H "Accept-Language: zh-CN" "$BASE/sys/user/info"` | `{"code":401,"msg":"未授权"}` | 中文 |
| 7 | 401 + `Accept-Language: am-ET` | `curl -H "Accept-Language: am-ET" "$BASE/sys/user/info"` | `{"code":401,"msg":"Unauthorized"}` | 无该语包，落英文兜底 |
| 8 | 401 + 无任何语言信息 | `curl "$BASE/sys/user/info"` | `{"code":401,"msg":"Unauthorized"}` | **兜底英文**（不是中文） |
| 9 | 业务错误 + `?lang=en_US` | `curl -H "Authorization: $TOKEN" "$BASE/<biz>/$NOT_EXIST?lang=en_US"` | `{"code":500,"msg":"...English..."}` | 英文 |
| 10 | 业务错误 + `?lang=zh_CN` | `curl -H "Authorization: $TOKEN" "$BASE/<biz>/$NOT_EXIST?lang=zh_CN"` | `{"code":500,"msg":"...中文..."}` | 中文 |
| 11 | 业务错误 + `?lang=am_ET` | `curl -H "Authorization: $TOKEN" "$BASE/<biz>/$NOT_EXIST?lang=am_ET"` | `{"code":500,"msg":"...阿姆哈拉..."}` | 阿姆哈拉语 |
| 12 | 业务错误 + 无参数 | `curl -H "Authorization: $TOKEN" "$BASE/<biz>/$NOT_EXIST"` | `{"code":500,"msg":"...English..."}` | **兜底英文** |
| 13 | 业务错误 + `Accept-Language: zh-CN` | `curl -H "Authorization: $TOKEN" -H "Accept-Language: zh-CN" "$BASE/<biz>/$NOT_EXIST"` | `{"code":500,"msg":"...中文..."}` | 中文 |
| 14 | 成功路径 | `curl -H "Authorization: $TOKEN" "$BASE/<biz>/page?lang=en_US"` | `{"code":0,"data":{...}}` | code:0 且字段正常 |
| 15 | 负对照 404 | `curl "$BASE/not/exist/path"` | HTTP 404 | 404 |

## 执行脚本

```bash
#!/bin/bash
# i18n-acceptance.sh
# 用法: bash i18n-acceptance.sh http://host:port <token>

BASE="${1:-http://localhost:8080}"
TOKEN="${2:-}"
PASS=0
FAIL=0

run_test() {
    local num=$1 desc=$2 cmd=$3 expected=$4
    echo -n "[$num] $desc ... "
    result=$(eval "$cmd" 2>&1)
    if echo "$result" | grep -qF "$expected"; then
        echo "PASS"
        ((PASS++))
    else
        echo "FAIL"
        echo "   expected: $expected"
        echo "   actual: $(echo "$result" | head -c 200)"
        ((FAIL++))
    fi
}

# --- 401 场景（无需 token）---
run_test 1 "401 + ?lang=en_US" \
    "curl -s '$BASE/sys/user/info?lang=en_US'" \
    '"msg":"Unauthorized"'

run_test 2 "401 + ?lang=zh_CN" \
    "curl -s '$BASE/sys/user/info?lang=zh_CN'" \
    '"msg":"未授权"'

run_test 3 "401 + ?lang=am_ET (fallback)" \
    "curl -s '$BASE/sys/user/info?lang=am_ET'" \
    '"msg":"Unauthorized"'

run_test 4 "401 + invalid lang (fallback)" \
    "curl -s '$BASE/sys/user/info?lang=bogus'" \
    '"msg":"Unauthorized"'

run_test 5 "401 + AL: en-US" \
    "curl -s -H 'Accept-Language: en-US' '$BASE/sys/user/info'" \
    '"msg":"Unauthorized"'

run_test 6 "401 + AL: zh-CN" \
    "curl -s -H 'Accept-Language: zh-CN' '$BASE/sys/user/info'" \
    '"msg":"未授权"'

run_test 7 "401 + AL: am-ET (fallback)" \
    "curl -s -H 'Accept-Language: am-ET' '$BASE/sys/user/info'" \
    '"msg":"Unauthorized"'

run_test 8 "401 + no lang (fallback to EN)" \
    "curl -s '$BASE/sys/user/info'" \
    '"msg":"Unauthorized"'

echo ""
echo "=== 401 scenarios: $PASS passed, $FAIL failed ==="

# 业务场景和成功路径需要替换 <biz> 和 $NOT_EXIST_ID
# 此处仅列出骨架，实际使用时需根据项目调整

echo ""
echo "NOTE: Tests 9-14 require replacing <biz> and NOT_EXIST_ID."

# 404 负对照
run_test 15 "404 negative control" \
    "curl -s -o /dev/null -w '%{http_code}' '$BASE/not/exist/path'" \
    "404"

echo ""
echo "================================"
echo "Total: $PASS passed, $FAIL failed (of executed tests)"
echo "================================"

[ $FAIL -eq 0 ] && exit 0 || exit 1
```

## 判据

- 15/15 通过 = 完成
- 任何一项失败 = 定位根因并修复，不接受「已知边界」文档化
- 特别关注 #8 和 #12（兜底英文），这是最容易漏掉的场景
