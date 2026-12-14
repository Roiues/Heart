#!/usr/bin/env bash
set -euo pipefail

# Heart CLI - 多域名多分支一键部署、Web 服务共存、拉取更新、状态查看与完全卸载管理脚本
# Repository: https://github.com/VAR7IANT/Heart

readonly HEART_DEFAULT_REPO_URL="${HEART_REPO_URL:-https://github.com/VAR7IANT/Heart.git}"
readonly HEART_DEFAULT_BRANCH="${HEART_BRANCH:-main}"
readonly HEART_CONFIG_DIR="${HEART_CONFIG_DIR:-/etc/heart}"
readonly HEART_CONFIG_FILE="${HEART_CONFIG_DIR}/config.env"
readonly HEART_SITES_DIR="${HEART_CONFIG_DIR}/sites"
readonly HEART_STANDALONE_DIR="${HEART_CONFIG_DIR}/standalone"
readonly HEART_BIN_PATH="${HEART_BIN_PATH:-/usr/local/bin/heart}"
readonly HEART_DEFAULT_REPO_DIR="${HEART_REPO_DIR:-/opt/heart}"
readonly HEART_DEFAULT_WEB_DIR="${HEART_WEB_DIR:-/var/www/heart}"
readonly HEART_SITES_WEB_ROOT="${HEART_SITES_WEB_ROOT:-${HEART_DEFAULT_WEB_DIR}-sites}"
readonly HEART_NGINX_ETC_DIR="${HEART_NGINX_ETC_DIR:-/etc/nginx}"
readonly HEART_CADDYFILE="${HEART_CADDYFILE:-/etc/caddy/Caddyfile}"
readonly HEART_APACHE_ETC_DIR="${HEART_APACHE_ETC_DIR:-/etc/apache2}"
readonly HEART_SYSTEMD_DIR="${HEART_SYSTEMD_DIR:-/etc/systemd/system}"
readonly HEART_LOG_DIR="${HEART_LOG_DIR:-/var/log}"
readonly HEART_STANDALONE_SERVICE_PREFIX="heart-web"
readonly HEART_LEGACY_STANDALONE_SERVICE="heart-web"
readonly HEART_SITE_FILES=("index.html" "style.css" "app.js" "heartbeat.js")

# 全局配置变量
CFG_REPO_URL="$HEART_DEFAULT_REPO_URL"
CFG_CLI_BRANCH="$HEART_DEFAULT_BRANCH"
CFG_REPO_DIR="$HEART_DEFAULT_REPO_DIR"
CFG_WEB_DIR="$HEART_DEFAULT_WEB_DIR"
CFG_INSTALLED_NGINX="no"
CFG_INSTALLED_CERTBOT="no"
CFG_MIGRATED_MULTISITE="no"

# 迁移兼容用（仅在从旧版单站点配置迁移时使用）
LEGACY_DOMAIN=""
LEGACY_HTTPS="no"
LEGACY_DEPLOY_MODE=""
LEGACY_PORT="80"
LEGACY_BIND_ADDR="0.0.0.0"
LEGACY_NGINX_CONF=""
LEGACY_NGINX_LINK=""
LEGACY_APACHE_CONF=""
LEGACY_CADDYFILE=""
LEGACY_STANDALONE_CONF=""
LEGACY_CERT_MANAGED="no"
MIGRATED_IN_MEMORY_DOMAIN=""

# 当前操作的站点配置变量
SITE_DOMAIN=""
SITE_BRANCH="$HEART_DEFAULT_BRANCH"
SITE_COMMIT=""
SITE_COMMIT_DATE=""
SITE_WEB_DIR=""
SITE_DEPLOY_MODE=""
SITE_HTTPS="no"
SITE_PORT="80"
SITE_BIND_ADDR="0.0.0.0"
SITE_NGINX_CONF=""
SITE_NGINX_LINK=""
SITE_APACHE_CONF=""
SITE_CADDYFILE=""
SITE_STANDALONE_CONF=""
SITE_STANDALONE_UNIT=""
SITE_STANDALONE_PID=""
SITE_CERT_MANAGED="no"

# 最近一次同步的结果元数据
LAST_SYNC_COMMIT=""
LAST_SYNC_DATE=""
LAST_SYNC_SUBJECT=""

# 端口探测结果
PORT_OWNER_BUSY="no"
PORT_OWNER_PROC=""
PORT_OWNER_PID=""
PORT_OWNER_EXE=""
PORT_OWNER_SUMMARY=""

# 颜色定义（非终端或 NO_COLOR 时自动关闭）
if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
    C_RESET=$'\033[0m'
    C_BOLD=$'\033[1m'
    C_DIM=$'\033[2m'
    C_RED=$'\033[31m'
    C_GREEN=$'\033[32m'
    C_YELLOW=$'\033[33m'
    C_BLUE=$'\033[34m'
    C_MAGENTA=$'\033[35m'
    C_CYAN=$'\033[36m'
else
    C_RESET="" C_BOLD="" C_DIM="" C_RED="" C_GREEN="" C_YELLOW="" C_BLUE="" C_MAGENTA="" C_CYAN=""
fi

info()    { printf '%b[信息]%b %s\n' "$C_CYAN" "$C_RESET" "$*"; }
ok()      { printf '%b[成功]%b %s\n' "$C_GREEN" "$C_RESET" "$*"; }
warn()    { printf '%b[警告]%b %s\n' "$C_YELLOW" "$C_RESET" "$*"; }
err()     { printf '%b[错误]%b %s\n' "$C_RED" "$C_RESET" "$*" >&2; }

has_tty() {
    [[ -t 0 ]] || ( exec </dev/tty ) 2>/dev/null
}

# 从终端安全读取输入（兼容管道调用）
tty_read() {
    local prompt="$1"
    local var_name="$2"
    local value=""
    if [[ -t 0 ]]; then
        IFS= read -r -p "$prompt" value || true
    elif ( exec </dev/tty ) 2>/dev/null; then
        IFS= read -r -p "$prompt" value </dev/tty || true
    else
        value=""
    fi
    printf -v "$var_name" '%s' "$value"
}

pause_prompt() {
    if has_tty; then
        local _dummy=""
        echo
        tty_read "按回车键继续..." _dummy
    fi
}

require_root() {
    if [[ "${HEART_SKIP_ROOT_CHECK:-0}" == "1" ]]; then
        return 0
    fi
    if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
        if command -v sudo >/dev/null 2>&1; then
            info "需要管理员权限，正在通过 sudo 重新运行..."
            exec sudo -E bash "$0" "$@"
        else
            err "请使用 root 权限运行此命令（例如：sudo heart $*）"
            exit 1
        fi
    fi
}

# 安全删除目录，防止误删系统根目录
safe_rm_dir() {
    local target="$1"
    if [[ -z "$target" || "$target" == "/" || "$target" == "/etc" || "$target" == "/opt" || "$target" == "/var" || "$target" == "/var/www" || "$target" == "/usr" || "$target" == "/usr/local" || "$target" == "/usr/local/bin" || "$target" == "/home" || "$target" == "/root" ]]; then
        err "拒绝删除受保护路径: '$target'"
        return 1
    fi
    if [[ "$target" != /* ]]; then
        err "拒绝删除非绝对路径: '$target'"
        return 1
    fi
    rm -rf -- "$target"
}

# 安全删除单个站点的网页目录（不删除多站点根目录，也不误删被其他站点共享的目录）
safe_rm_site_web_dir() {
    local target="$1"
    local current_domain="$2"
    if [[ -z "$target" ]]; then
        return 0
    fi
    if [[ "$target" == "$HEART_SITES_WEB_ROOT" ]]; then
        err "拒绝在单站点移除时删除站点根目录: '$target'"
        return 1
    fi
    if [[ -d "$HEART_SITES_DIR" ]]; then
        local f other_dom other_dir
        for f in "${HEART_SITES_DIR}"/*.env; do
            [[ -f "$f" ]] || continue
            other_dom="$(basename "$f" .env)"
            if [[ "$other_dom" == "$current_domain" ]]; then
                continue
            fi
            other_dir="$(awk -F= '/^SITE_WEB_DIR=/{val=$2; gsub(/^["'\'']|["'\'']$/, "", val); print val; exit}' "$f" 2>/dev/null || true)"
            if [[ -n "$other_dir" && "$other_dir" == "$target" ]]; then
                warn "站点目录 ${target} 仍被 ${other_dom} 引用，保留该目录。"
                return 0
            fi
        done
    fi
    safe_rm_dir "$target"
}

# ==============================================================================
# 配置加载、保存与旧版单站点自动迁移
# ==============================================================================

reset_global_config_vars() {
    CFG_REPO_URL="$HEART_DEFAULT_REPO_URL"
    CFG_CLI_BRANCH="$HEART_DEFAULT_BRANCH"
    CFG_REPO_DIR="$HEART_DEFAULT_REPO_DIR"
    CFG_WEB_DIR="$HEART_DEFAULT_WEB_DIR"
    CFG_INSTALLED_NGINX="no"
    CFG_INSTALLED_CERTBOT="no"
    CFG_MIGRATED_MULTISITE="no"

    LEGACY_DOMAIN=""
    LEGACY_HTTPS="no"
    LEGACY_DEPLOY_MODE=""
    LEGACY_PORT="80"
    LEGACY_BIND_ADDR="0.0.0.0"
    LEGACY_NGINX_CONF=""
    LEGACY_NGINX_LINK=""
    LEGACY_APACHE_CONF=""
    LEGACY_CADDYFILE=""
    LEGACY_STANDALONE_CONF=""
    LEGACY_CERT_MANAGED="no"
    MIGRATED_IN_MEMORY_DOMAIN=""
}

reset_site_vars() {
    SITE_DOMAIN=""
    SITE_BRANCH="$CFG_CLI_BRANCH"
    SITE_COMMIT=""
    SITE_COMMIT_DATE=""
    SITE_WEB_DIR=""
    SITE_DEPLOY_MODE=""
    SITE_HTTPS="no"
    SITE_PORT="80"
    SITE_BIND_ADDR="0.0.0.0"
    SITE_NGINX_CONF=""
    SITE_NGINX_LINK=""
    SITE_APACHE_CONF=""
    SITE_CADDYFILE=""
    SITE_STANDALONE_CONF=""
    SITE_STANDALONE_UNIT=""
    SITE_STANDALONE_PID=""
    SITE_CERT_MANAGED="no"
}

site_config_path() {
    local domain="$1"
    printf '%s/%s.env' "$HEART_SITES_DIR" "$domain"
}

save_global_config() {
    mkdir -p "$HEART_CONFIG_DIR"
    chmod 755 "$HEART_CONFIG_DIR"
    cat > "$HEART_CONFIG_FILE" <<EOF
# Heart 全局配置文件
CFG_REPO_URL="${CFG_REPO_URL}"
CFG_CLI_BRANCH="${CFG_CLI_BRANCH}"
CFG_REPO_DIR="${CFG_REPO_DIR}"
CFG_WEB_DIR="${CFG_WEB_DIR}"
CFG_INSTALLED_NGINX="${CFG_INSTALLED_NGINX}"
CFG_INSTALLED_CERTBOT="${CFG_INSTALLED_CERTBOT}"
CFG_MIGRATED_MULTISITE="${CFG_MIGRATED_MULTISITE}"
EOF
    chmod 644 "$HEART_CONFIG_FILE"
}

save_site_config() {
    if [[ -z "$SITE_DOMAIN" ]]; then
        err "内部错误: SITE_DOMAIN 为空，无法保存站点配置"
        return 1
    fi
    mkdir -p "$HEART_SITES_DIR"
    chmod 755 "$HEART_SITES_DIR"
    local path
    path="$(site_config_path "$SITE_DOMAIN")"
    cat > "$path" <<EOF
# Heart 站点配置文件 (${SITE_DOMAIN})
SITE_DOMAIN="${SITE_DOMAIN}"
SITE_BRANCH="${SITE_BRANCH}"
SITE_COMMIT="${SITE_COMMIT}"
SITE_COMMIT_DATE="${SITE_COMMIT_DATE}"
SITE_WEB_DIR="${SITE_WEB_DIR}"
SITE_DEPLOY_MODE="${SITE_DEPLOY_MODE}"
SITE_HTTPS="${SITE_HTTPS}"
SITE_PORT="${SITE_PORT}"
SITE_BIND_ADDR="${SITE_BIND_ADDR}"
SITE_NGINX_CONF="${SITE_NGINX_CONF}"
SITE_NGINX_LINK="${SITE_NGINX_LINK}"
SITE_APACHE_CONF="${SITE_APACHE_CONF}"
SITE_CADDYFILE="${SITE_CADDYFILE}"
SITE_STANDALONE_CONF="${SITE_STANDALONE_CONF}"
SITE_STANDALONE_UNIT="${SITE_STANDALONE_UNIT}"
SITE_STANDALONE_PID="${SITE_STANDALONE_PID}"
SITE_CERT_MANAGED="${SITE_CERT_MANAGED}"
EOF
    chmod 644 "$path"
}

populate_site_from_legacy() {
    reset_site_vars
    SITE_DOMAIN="$LEGACY_DOMAIN"
    SITE_BRANCH="${CFG_CLI_BRANCH:-$HEART_DEFAULT_BRANCH}"
    SITE_WEB_DIR="$CFG_WEB_DIR"
    SITE_DEPLOY_MODE="${LEGACY_DEPLOY_MODE:-nginx}"
    SITE_HTTPS="${LEGACY_HTTPS:-no}"
    SITE_PORT="${LEGACY_PORT:-80}"
    SITE_BIND_ADDR="${LEGACY_BIND_ADDR:-0.0.0.0}"
    SITE_NGINX_CONF="$LEGACY_NGINX_CONF"
    SITE_NGINX_LINK="$LEGACY_NGINX_LINK"
    SITE_APACHE_CONF="$LEGACY_APACHE_CONF"
    SITE_CADDYFILE="$LEGACY_CADDYFILE"
    SITE_STANDALONE_CONF="$LEGACY_STANDALONE_CONF"
    if [[ "$SITE_DEPLOY_MODE" == "standalone" ]]; then
        SITE_STANDALONE_UNIT="$HEART_LEGACY_STANDALONE_SERVICE"
        SITE_STANDALONE_PID="${HEART_CONFIG_DIR}/heart-nginx.pid"
    fi
    SITE_CERT_MANAGED="${LEGACY_CERT_MANAGED:-no}"

    if [[ -d "${CFG_REPO_DIR}/.git" ]] && command -v git >/dev/null 2>&1; then
        SITE_COMMIT="$(git -C "$CFG_REPO_DIR" rev-parse --short HEAD 2>/dev/null || true)"
        SITE_COMMIT_DATE="$(git -C "$CFG_REPO_DIR" log -1 --format=%cs 2>/dev/null || true)"
    fi
}

migrate_legacy_config_if_needed() {
    if [[ "$CFG_MIGRATED_MULTISITE" == "yes" || -z "$LEGACY_DOMAIN" ]]; then
        return 0
    fi
    local target_file
    target_file="$(site_config_path "$LEGACY_DOMAIN")"
    if [[ -f "$target_file" ]]; then
        CFG_MIGRATED_MULTISITE="yes"
        return 0
    fi

    populate_site_from_legacy
    if [[ -w "$HEART_CONFIG_DIR" ]] || { [[ ! -d "$HEART_CONFIG_DIR" ]] && [[ -w "$(dirname "$HEART_CONFIG_DIR")" ]]; }; then
        save_site_config
        CFG_MIGRATED_MULTISITE="yes"
        save_global_config
    else
        # 非 root 用户运行只读查询命令时保留内存迁移视图
        MIGRATED_IN_MEMORY_DOMAIN="$LEGACY_DOMAIN"
    fi
}

load_global_config() {
    reset_global_config_vars
    if [[ -f "$HEART_CONFIG_FILE" ]]; then
        local line key val
        while IFS= read -r line || [[ -n "$line" ]]; do
            [[ -z "$line" || "$line" == \#* ]] && continue
            key="${line%%=*}"
            val="${line#*=}"
            val="${val#\"}"
            val="${val%\"}"
            val="${val#\'}"
            val="${val%\'}"
            case "$key" in
                CFG_REPO_URL)          CFG_REPO_URL="$val" ;;
                CFG_CLI_BRANCH)        CFG_CLI_BRANCH="$val" ;;
                CFG_BRANCH)            CFG_CLI_BRANCH="$val" ;;
                CFG_REPO_DIR)          CFG_REPO_DIR="$val" ;;
                CFG_WEB_DIR)           CFG_WEB_DIR="$val" ;;
                CFG_INSTALLED_NGINX)   CFG_INSTALLED_NGINX="$val" ;;
                CFG_INSTALLED_CERTBOT) CFG_INSTALLED_CERTBOT="$val" ;;
                CFG_MIGRATED_MULTISITE) CFG_MIGRATED_MULTISITE="$val" ;;
                CFG_DOMAIN)            LEGACY_DOMAIN="$val" ;;
                CFG_HTTPS)             LEGACY_HTTPS="$val" ;;
                CFG_DEPLOY_MODE)       LEGACY_DEPLOY_MODE="$val" ;;
                CFG_PORT)              LEGACY_PORT="$val" ;;
                CFG_BIND_ADDR)         LEGACY_BIND_ADDR="$val" ;;
                CFG_NGINX_CONF)        LEGACY_NGINX_CONF="$val" ;;
                CFG_NGINX_LINK)        LEGACY_NGINX_LINK="$val" ;;
                CFG_APACHE_CONF)       LEGACY_APACHE_CONF="$val" ;;
                CFG_CADDYFILE)         LEGACY_CADDYFILE="$val" ;;
                CFG_STANDALONE_CONF)   LEGACY_STANDALONE_CONF="$val" ;;
                CFG_CERT_MANAGED)      LEGACY_CERT_MANAGED="$val" ;;
            esac
        done < "$HEART_CONFIG_FILE"
    fi
    if [[ -z "$CFG_CLI_BRANCH" ]]; then
        CFG_CLI_BRANCH="$HEART_DEFAULT_BRANCH"
    fi
    migrate_legacy_config_if_needed
}

load_site_config() {
    local domain="$1"
    reset_site_vars
    local path
    path="$(site_config_path "$domain")"
    if [[ ! -f "$path" ]]; then
        if [[ -n "$MIGRATED_IN_MEMORY_DOMAIN" && "$domain" == "$MIGRATED_IN_MEMORY_DOMAIN" ]]; then
            populate_site_from_legacy
            return 0
        fi
        return 1
    fi

    local line key val
    while IFS= read -r line || [[ -n "$line" ]]; do
        [[ -z "$line" || "$line" == \#* ]] && continue
        key="${line%%=*}"
        val="${line#*=}"
        val="${val#\"}"
        val="${val%\"}"
        val="${val#\'}"
        val="${val%\'}"
        case "$key" in
            SITE_DOMAIN)          SITE_DOMAIN="$val" ;;
            SITE_BRANCH)          SITE_BRANCH="$val" ;;
            SITE_COMMIT)          SITE_COMMIT="$val" ;;
            SITE_COMMIT_DATE)     SITE_COMMIT_DATE="$val" ;;
            SITE_WEB_DIR)         SITE_WEB_DIR="$val" ;;
            SITE_DEPLOY_MODE)     SITE_DEPLOY_MODE="$val" ;;
            SITE_HTTPS)           SITE_HTTPS="$val" ;;
            SITE_PORT)            SITE_PORT="$val" ;;
            SITE_BIND_ADDR)       SITE_BIND_ADDR="$val" ;;
            SITE_NGINX_CONF)      SITE_NGINX_CONF="$val" ;;
            SITE_NGINX_LINK)      SITE_NGINX_LINK="$val" ;;
            SITE_APACHE_CONF)     SITE_APACHE_CONF="$val" ;;
            SITE_CADDYFILE)       SITE_CADDYFILE="$val" ;;
            SITE_STANDALONE_CONF) SITE_STANDALONE_CONF="$val" ;;
            SITE_STANDALONE_UNIT) SITE_STANDALONE_UNIT="$val" ;;
            SITE_STANDALONE_PID)  SITE_STANDALONE_PID="$val" ;;
            SITE_CERT_MANAGED)    SITE_CERT_MANAGED="$val" ;;
        esac
    done < "$path"

    if [[ -z "$SITE_DOMAIN" ]]; then
        SITE_DOMAIN="$domain"
    fi
    if [[ -z "$SITE_BRANCH" ]]; then
        SITE_BRANCH="$CFG_CLI_BRANCH"
    fi
    if [[ -z "$SITE_PORT" ]]; then
        SITE_PORT="80"
    fi
    if [[ -z "$SITE_BIND_ADDR" ]]; then
        SITE_BIND_ADDR="0.0.0.0"
    fi
    if [[ -z "$SITE_WEB_DIR" ]]; then
        SITE_WEB_DIR="${HEART_SITES_WEB_ROOT}/${SITE_DOMAIN}"
    fi
    return 0
}

site_exists() {
    local domain="$1"
    local path
    path="$(site_config_path "$domain")"
    if [[ -f "$path" ]]; then
        return 0
    fi
    if [[ -n "$MIGRATED_IN_MEMORY_DOMAIN" && "$domain" == "$MIGRATED_IN_MEMORY_DOMAIN" ]]; then
        return 0
    fi
    return 1
}

list_site_domains() {
    local domains=() f
    if [[ -d "$HEART_SITES_DIR" ]]; then
        for f in "${HEART_SITES_DIR}"/*.env; do
            [[ -f "$f" ]] || continue
            domains+=("$(basename "$f" .env)")
        done
    fi
    if [[ -n "$MIGRATED_IN_MEMORY_DOMAIN" ]]; then
        local found="no" d
        if [[ ${#domains[@]} -gt 0 ]]; then
            for d in "${domains[@]}"; do
                if [[ "$d" == "$MIGRATED_IN_MEMORY_DOMAIN" ]]; then
                    found="yes"
                    break
                fi
            done
        fi
        if [[ "$found" == "no" ]]; then
            domains+=("$MIGRATED_IN_MEMORY_DOMAIN")
        fi
    fi
    if [[ ${#domains[@]} -gt 0 ]]; then
        printf '%s\n' "${domains[@]}" | LC_ALL=C sort
    fi
}

count_sites() {
    local domains=() d
    while IFS= read -r d; do
        [[ -n "$d" ]] && domains+=("$d")
    done < <(list_site_domains)
    printf '%d' "${#domains[@]}"
}

# ==============================================================================
# 系统包管理器与基础校验
# ==============================================================================

detect_pkg_manager() {
    if command -v apt-get >/dev/null 2>&1; then
        echo "apt"
    elif command -v dnf >/dev/null 2>&1; then
        echo "dnf"
    elif command -v yum >/dev/null 2>&1; then
        echo "yum"
    elif command -v apk >/dev/null 2>&1; then
        echo "apk"
    elif command -v pacman >/dev/null 2>&1; then
        echo "pacman"
    else
        echo "unknown"
    fi
}

pkg_install() {
    local pm
    pm="$(detect_pkg_manager)"
    case "$pm" in
        apt)
            DEBIAN_FRONTEND=noninteractive apt-get update -qq
            DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@"
            ;;
        dnf)
            dnf install -y -q "$@"
            ;;
        yum)
            yum install -y -q "$@"
            ;;
        apk)
            apk add --no-cache "$@"
            ;;
        pacman)
            pacman -Sy --noconfirm --needed "$@"
            ;;
        *)
            err "未识别的包管理器，请手动安装: $*"
            return 1
            ;;
    esac
}

pkg_remove() {
    local pm
    pm="$(detect_pkg_manager)"
    case "$pm" in
        apt)
            DEBIAN_FRONTEND=noninteractive apt-get purge -y -qq "$@" || true
            DEBIAN_FRONTEND=noninteractive apt-get autoremove -y -qq || true
            ;;
        dnf)
            dnf remove -y -q "$@" || true
            ;;
        yum)
            yum remove -y -q "$@" || true
            ;;
        apk)
            apk del "$@" || true
            ;;
        pacman)
            pacman -Rns --noconfirm "$@" || true
            ;;
        *)
            warn "未识别的包管理器，请手动卸载: $*"
            ;;
    esac
}

normalize_domain() {
    local raw="$1"
    raw="$(printf '%s' "$raw" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')"
    raw="${raw#http://}"
    raw="${raw#https://}"
    raw="${raw%%/*}"
    raw="${raw%%:*}"
    raw="${raw%.}"
    printf '%s' "$raw"
}

validate_domain() {
    local domain="$1"
    if [[ -z "$domain" || ${#domain} -gt 253 ]]; then
        return 1
    fi
    if [[ ! "$domain" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]; then
        return 1
    fi
    return 0
}

validate_port() {
    local p="$1"
    [[ "$p" =~ ^[0-9]+$ ]] && (( p >= 1 && p <= 65535 ))
}

validate_branch_name() {
    local branch="$1"
    if [[ -z "$branch" ]]; then
        return 1
    fi
    if [[ "$branch" =~ [[:space:]] ]] || [[ "$branch" == -* ]] || [[ "$branch" == /* ]] || [[ "$branch" == */ ]] || [[ "$branch" == *..* ]] || [[ "$branch" == *//* ]] || [[ "$branch" == *.lock ]] || [[ "$branch" == *@{* ]]; then
        return 1
    fi
    if [[ ! "$branch" =~ ^[A-Za-z0-9._/-]+$ ]]; then
        return 1
    fi
    if command -v git >/dev/null 2>&1; then
        git check-ref-format --branch "$branch" >/dev/null 2>&1 || return 1
    fi
    return 0
}

# ==============================================================================
# Git 仓库、远程分支发现与分支文件同步
# ==============================================================================

ensure_repo() {
    if [[ -d "${CFG_REPO_DIR}/.git" ]]; then
        return 0
    fi
    if ! command -v git >/dev/null 2>&1; then
        info "正在安装 git..."
        pkg_install git || return 1
    fi
    info "正在克隆 Heart 仓库至 ${CFG_REPO_DIR}..."
    mkdir -p "$(dirname "$CFG_REPO_DIR")"
    if [[ -d "$CFG_REPO_DIR" ]]; then
        safe_rm_dir "$CFG_REPO_DIR" || return 1
    fi
    git clone --depth=1 --branch "$CFG_CLI_BRANCH" "$CFG_REPO_URL" "$CFG_REPO_DIR"
}

get_local_cli_version() {
    if [[ -d "${CFG_REPO_DIR}/.git" ]] && command -v git >/dev/null 2>&1; then
        local hash date_str
        hash="$(git -C "$CFG_REPO_DIR" rev-parse --short HEAD 2>/dev/null || echo "unknown")"
        date_str="$(git -C "$CFG_REPO_DIR" log -1 --format=%cs 2>/dev/null || echo "")"
        if [[ -n "$date_str" ]]; then
            echo "${hash} (${date_str})"
        else
            echo "${hash}"
        fi
    else
        echo "未知"
    fi
}

# 输出格式: <short_sha>\t<branch_name>（默认分支排第一位，其余按字母序）
list_remote_branches() {
    if ! command -v git >/dev/null 2>&1; then
        return 1
    fi
    local raw=""
    raw="$(git ls-remote --heads "$CFG_REPO_URL" 2>/dev/null || true)"
    if [[ -z "$raw" ]]; then
        return 1
    fi

    local default_line="" others=() line sha ref bname short_sha
    while IFS= read -r line; do
        [[ -z "$line" ]] && continue
        sha="${line%%$'\t'*}"
        ref="${line#*$'\t'}"
        bname="${ref#refs/heads/}"
        [[ -z "$bname" ]] && continue
        short_sha="${sha:0:7}"
        if [[ "$bname" == "$CFG_CLI_BRANCH" ]]; then
            default_line="${short_sha}"$'\t'"${bname}"
        else
            others+=("${short_sha}"$'\t'"${bname}")
        fi
    done <<<"$raw"

    if [[ -n "$default_line" ]]; then
        printf '%s\n' "$default_line"
    fi
    if [[ ${#others[@]} -gt 0 ]]; then
        printf '%s\n' "${others[@]}" | LC_ALL=C sort -t $'\t' -k2,2
    fi
}

# 交互式选择分支（返回码: 0=已选并写入 out_var，2=用户取消，1=出错）
prompt_select_branch() {
    local default_branch="$1"
    local out_var="$2"

    local branch_names=() branch_hashes=() line sha bname
    while IFS=$'\t' read -r sha bname; do
        [[ -z "$bname" ]] && continue
        branch_hashes+=("$sha")
        branch_names+=("$bname")
    done < <(list_remote_branches || true)

    echo
    if [[ ${#branch_names[@]} -gt 0 ]]; then
        info "可用远程分支列表 (${CFG_REPO_URL})："
        local i tag
        for ((i = 0; i < ${#branch_names[@]}; i++)); do
            tag=""
            if [[ "${branch_names[$i]}" == "$default_branch" ]]; then
                tag=" ${C_GREEN}[默认]${C_RESET}"
            fi
            printf '  %b%2d.%b %-32s %b(%s)%b%b\n' \
                "$C_CYAN" "$((i + 1))" "$C_RESET" "${branch_names[$i]}" "$C_DIM" "${branch_hashes[$i]}" "$C_RESET" "$tag"
        done
    else
        warn "暂时无法在线拉取远程分支列表，你可以直接输入分支名。"
    fi

    while true; do
        local input=""
        if [[ ${#branch_names[@]} -gt 0 ]]; then
            tty_read "请选择分支 [输入编号或分支名，直接回车默认 ${default_branch}，q 取消]: " input
        else
            tty_read "请输入分支名 [直接回车默认 ${default_branch}，q 取消]: " input
        fi

        input="$(printf '%s' "$input" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
        if [[ -z "$input" ]]; then
            printf -v "$out_var" '%s' "$default_branch"
            return 0
        fi
        if [[ "$input" == "q" || "$input" == "Q" ]]; then
            return 2
        fi
        if [[ "$input" =~ ^[0-9]+$ ]] && (( ${#branch_names[@]} > 0 )); then
            if (( input >= 1 && input <= ${#branch_names[@]} )); then
                printf -v "$out_var" '%s' "${branch_names[$((input - 1))]}"
                return 0
            fi
            err "编号超出范围，请输入 1-${#branch_names[@]} 之间的数字或直接输入分支名。"
            continue
        fi
        if validate_branch_name "$input"; then
            printf -v "$out_var" '%s' "$input"
            return 0
        fi
        err "分支名格式无效: ${input}"
    done
}

# 从指定分支拉取静态文件到目标目录（不切换 /opt/heart 工作树，保留目标目录下的 .well-known）
fetch_and_sync_branch() {
    local branch="$1"
    local target_web_dir="$2"

    if ! validate_branch_name "$branch"; then
        err "分支名格式无效: ${branch}"
        return 1
    fi

    ensure_repo || return 1

    info "正在拉取分支 '${branch}' 最新代码..."
    if ! git -C "$CFG_REPO_DIR" fetch --depth=1 --no-tags origin "refs/heads/${branch}"; then
        err "拉取分支 '${branch}' 失败，请确认远程存在该分支（可运行 heart branches 查看可用分支）。"
        return 1
    fi

    LAST_SYNC_COMMIT="$(git -C "$CFG_REPO_DIR" rev-parse --short FETCH_HEAD 2>/dev/null || echo "unknown")"
    LAST_SYNC_DATE="$(git -C "$CFG_REPO_DIR" log -1 --format=%cs FETCH_HEAD 2>/dev/null || echo "")"
    LAST_SYNC_SUBJECT="$(git -C "$CFG_REPO_DIR" log -1 --format=%s FETCH_HEAD 2>/dev/null || echo "")"

    local stage_base stage_dir
    stage_base="$(mktemp -d)"
    stage_dir="${stage_base}/site"
    mkdir -p "$stage_dir"

    if command -v tar >/dev/null 2>&1; then
        if ! git -C "$CFG_REPO_DIR" archive --format=tar FETCH_HEAD | tar -xf - -C "$stage_dir"; then
            err "导出分支 '${branch}' 文件失败。"
            rm -rf -- "$stage_base"
            return 1
        fi
    else
        if ! GIT_INDEX_FILE="${stage_base}/tmp.index" git -C "$CFG_REPO_DIR" read-tree FETCH_HEAD || \
           ! GIT_INDEX_FILE="${stage_base}/tmp.index" git -C "$CFG_REPO_DIR" checkout-index -a -f --prefix="${stage_dir}/"; then
            err "检出分支 '${branch}' 文件失败。"
            rm -rf -- "$stage_base"
            return 1
        fi
    fi

    if [[ ! -f "${stage_dir}/index.html" ]]; then
        err "分支 '${branch}' 根目录缺少 index.html，无法作为静态站点部署。"
        rm -rf -- "$stage_base"
        return 1
    fi

    # 剥离安装脚本、文档及隐藏目录，仅保留静态网页文件
    rm -rf -- "${stage_dir}/install.sh" "${stage_dir}/heart.sh" "${stage_dir}/README.md" "${stage_dir}/LICENSE" "${stage_dir}/docs"
    find "$stage_dir" -mindepth 1 -maxdepth 1 -name '.*' -exec rm -rf -- {} +

    mkdir -p "$target_web_dir"
    chmod 755 "$target_web_dir"

    # 清理旧文件，保留 Let's Encrypt 验证目录 .well-known
    find "$target_web_dir" -mindepth 1 -maxdepth 1 ! -name '.well-known' -exec rm -rf -- {} +
    cp -a "${stage_dir}/." "${target_web_dir}/"

    find "$target_web_dir" -type d -exec chmod 755 {} +
    find "$target_web_dir" -type f -exec chmod 644 {} +

    rm -rf -- "$stage_base"
    ok "分支 ${branch} (${LAST_SYNC_COMMIT}) 已同步至 ${target_web_dir}"
}

# ==============================================================================
# 端口占用探测与服务状态检查
# ==============================================================================

has_systemd() {
    command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]
}

nginx_is_active() {
    if has_systemd; then
        systemctl is-active --quiet nginx 2>/dev/null
        return $?
    elif command -v rc-service >/dev/null 2>&1; then
        rc-service nginx status >/dev/null 2>&1
        return $?
    elif command -v service >/dev/null 2>&1; then
        service nginx status >/dev/null 2>&1
        return $?
    elif pgrep -x nginx >/dev/null 2>&1; then
        return 0
    fi
    return 1
}

caddy_is_active() {
    if has_systemd; then
        systemctl is-active --quiet caddy 2>/dev/null
        return $?
    elif pgrep -x caddy >/dev/null 2>&1; then
        return 0
    fi
    return 1
}

apache_is_active() {
    if has_systemd; then
        systemctl is-active --quiet apache2 2>/dev/null
        return $?
    elif pgrep -x apache2 >/dev/null 2>&1; then
        return 0
    fi
    return 1
}

site_standalone_is_active() {
    local unit="${1:-$SITE_STANDALONE_UNIT}"
    local pidfile="${2:-$SITE_STANDALONE_PID}"
    if has_systemd && [[ -n "$unit" ]]; then
        systemctl is-active --quiet "$unit" 2>/dev/null
        return $?
    fi
    if [[ -n "$pidfile" && -f "$pidfile" ]]; then
        local pid
        pid="$(cat "$pidfile" 2>/dev/null || true)"
        [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null && return 0
    fi
    return 1
}

detect_port_owner() {
    local port="$1"
    PORT_OWNER_BUSY="no"
    PORT_OWNER_PROC=""
    PORT_OWNER_PID=""
    PORT_OWNER_EXE=""
    PORT_OWNER_SUMMARY=""

    if [[ "$port" == "80" && -n "${HEART_MOCK_PORT80_OWNER:-}" ]]; then
        if [[ "$HEART_MOCK_PORT80_OWNER" == "none" ]]; then
            return 1
        fi
        PORT_OWNER_BUSY="yes"
        IFS=':' read -r PORT_OWNER_PROC PORT_OWNER_PID PORT_OWNER_EXE <<<"$HEART_MOCK_PORT80_OWNER"
        PORT_OWNER_SUMMARY="${PORT_OWNER_PROC:-unknown}${PORT_OWNER_PID:+ (PID ${PORT_OWNER_PID})}${PORT_OWNER_EXE:+ [${PORT_OWNER_EXE}]}"
        return 0
    fi

    if [[ -n "${HEART_MOCK_BUSY_PORTS:-}" ]]; then
        local mp
        for mp in ${HEART_MOCK_BUSY_PORTS//,/ }; do
            if [[ "$mp" == "$port" ]]; then
                PORT_OWNER_BUSY="yes"
                PORT_OWNER_PROC="mock-service"
                PORT_OWNER_SUMMARY="mock-service (port ${port})"
                return 0
            fi
        done
    fi

    local line=""
    if command -v ss >/dev/null 2>&1; then
        line="$(ss -H -tlnp "sport = :${port}" 2>/dev/null | head -n 1 || true)"
        if [[ -n "$line" ]]; then
            PORT_OWNER_BUSY="yes"
            if [[ "$line" =~ \"([^\"]+)\",pid=([0-9]+) ]]; then
                PORT_OWNER_PROC="${BASH_REMATCH[1]}"
                PORT_OWNER_PID="${BASH_REMATCH[2]}"
            fi
        fi
    elif command -v netstat >/dev/null 2>&1; then
        line="$(netstat -tlnp 2>/dev/null | awk -v p=":${port}" '$4 ~ p"$" {print; exit}' || true)"
        if [[ -n "$line" ]]; then
            PORT_OWNER_BUSY="yes"
            local pid_prog
            pid_prog="$(awk '{print $7}' <<<"$line")"
            if [[ "$pid_prog" =~ ^([0-9]+)/(.+)$ ]]; then
                PORT_OWNER_PID="${BASH_REMATCH[1]}"
                PORT_OWNER_PROC="${BASH_REMATCH[2]}"
            fi
        fi
    elif command -v lsof >/dev/null 2>&1; then
        line="$(lsof -nP -iTCP:"${port}" -sTCP:LISTEN 2>/dev/null | awk 'NR==2 {print $1, $2}' || true)"
        if [[ -n "$line" ]]; then
            PORT_OWNER_BUSY="yes"
            PORT_OWNER_PROC="$(awk '{print $1}' <<<"$line")"
            PORT_OWNER_PID="$(awk '{print $2}' <<<"$line")"
        fi
    fi

    if [[ "$PORT_OWNER_BUSY" != "yes" ]]; then
        return 1
    fi

    if [[ -n "$PORT_OWNER_PID" && -r "/proc/${PORT_OWNER_PID}/exe" ]]; then
        PORT_OWNER_EXE="$(readlink -f "/proc/${PORT_OWNER_PID}/exe" 2>/dev/null || true)"
    fi

    if [[ -n "$PORT_OWNER_PROC" ]]; then
        PORT_OWNER_SUMMARY="${PORT_OWNER_PROC}${PORT_OWNER_PID:+ (PID ${PORT_OWNER_PID})}${PORT_OWNER_EXE:+ [${PORT_OWNER_EXE}]}"
    else
        PORT_OWNER_SUMMARY="未知进程（请检查 ss -tlnp 'sport = :${port}'）"
    fi
    return 0
}

is_port_80_conflict() {
    if ! detect_port_owner 80; then
        return 1
    fi
    if [[ "$PORT_OWNER_PROC" == "nginx" ]] && nginx_is_active; then
        return 1
    fi
    return 0
}

# 检查自定义端口是否已被 Heart 的其他独立端口站点占用
is_port_used_by_other_site() {
    local port="$1"
    local exclude_domain="${2:-}"
    if [[ ! -d "$HEART_SITES_DIR" ]]; then
        return 1
    fi
    local f dom mode sport
    for f in "${HEART_SITES_DIR}"/*.env; do
        [[ -f "$f" ]] || continue
        dom="$(basename "$f" .env)"
        if [[ -n "$exclude_domain" && "$dom" == "$exclude_domain" ]]; then
            continue
        fi
        mode="$(awk -F= '/^SITE_DEPLOY_MODE=/{val=$2; gsub(/^["'\'']|["'\'']$/, "", val); print val; exit}' "$f" 2>/dev/null || true)"
        sport="$(awk -F= '/^SITE_PORT=/{val=$2; gsub(/^["'\'']|["'\'']$/, "", val); print val; exit}' "$f" 2>/dev/null || true)"
        if [[ "$mode" == "standalone" && "$sport" == "$port" ]]; then
            return 0
        fi
    done
    return 1
}

suggest_free_port() {
    local p
    for ((p = 8080; p <= 8199; p++)); do
        if is_port_used_by_other_site "$p" ""; then
            continue
        fi
        if detect_port_owner "$p"; then
            continue
        fi
        printf '%d' "$p"
        return 0
    done
    printf '8080'
}

get_site_service_label() {
    case "${SITE_DEPLOY_MODE:-}" in
        caddy)
            if caddy_is_active; then
                echo "${C_GREEN}运行中${C_RESET} (Caddy)"
            else
                echo "${C_RED}未运行${C_RESET} (Caddy)"
            fi
            ;;
        apache)
            if apache_is_active; then
                echo "${C_GREEN}运行中${C_RESET} (Apache2)"
            else
                echo "${C_RED}未运行${C_RESET} (Apache2)"
            fi
            ;;
        standalone)
            if site_standalone_is_active "$SITE_STANDALONE_UNIT" "$SITE_STANDALONE_PID"; then
                echo "${C_GREEN}运行中${C_RESET} (独立端口 ${SITE_BIND_ADDR}:${SITE_PORT})"
            else
                echo "${C_RED}未运行${C_RESET} (独立端口 ${SITE_BIND_ADDR}:${SITE_PORT})"
            fi
            ;;
        static)
            echo "${C_CYAN}静态目录模式${C_RESET} (由现有 Web 服务托管)"
            ;;
        nginx|*)
            if ! command -v nginx >/dev/null 2>&1; then
                echo "${C_YELLOW}未安装 Nginx${C_RESET}"
            elif nginx_is_active; then
                echo "${C_GREEN}运行中${C_RESET} (Nginx)"
            else
                echo "${C_RED}未运行${C_RESET} (Nginx)"
            fi
            ;;
    esac
}

get_site_access_url() {
    case "${SITE_DEPLOY_MODE:-nginx}" in
        standalone)
            if [[ "$SITE_BIND_ADDR" == "127.0.0.1" ]]; then
                echo "http://127.0.0.1:${SITE_PORT}"
            else
                echo "http://${SITE_DOMAIN}:${SITE_PORT}"
            fi
            ;;
        static)
            echo "${SITE_WEB_DIR}"
            ;;
        *)
            if [[ "$SITE_HTTPS" == "yes" ]]; then
                echo "https://${SITE_DOMAIN}"
            else
                echo "http://${SITE_DOMAIN}"
            fi
            ;;
    esac
}

# ==============================================================================
# Nginx / Caddy / Apache / Standalone 管理函数
# ==============================================================================

nginx_enable_and_start() {
    if has_systemd; then
        systemctl enable nginx >/dev/null 2>&1 || true
        systemctl start nginx
    elif command -v rc-service >/dev/null 2>&1; then
        rc-update add nginx default >/dev/null 2>&1 || true
        rc-service nginx start
    elif command -v service >/dev/null 2>&1; then
        service nginx start
    else
        nginx
    fi
}

nginx_reload() {
    if ! nginx_is_active; then
        nginx_enable_and_start || return 1
        return 0
    fi
    if has_systemd; then
        systemctl reload nginx
    elif command -v rc-service >/dev/null 2>&1; then
        rc-service nginx reload
    elif command -v service >/dev/null 2>&1; then
        service nginx reload
    else
        nginx -s reload
    fi
}

nginx_stop_and_disable() {
    if has_systemd; then
        systemctl stop nginx >/dev/null 2>&1 || true
        systemctl disable nginx >/dev/null 2>&1 || true
    elif command -v rc-service >/dev/null 2>&1; then
        rc-service nginx stop >/dev/null 2>&1 || true
        rc-update del nginx default >/dev/null 2>&1 || true
    elif command -v service >/dev/null 2>&1; then
        service nginx stop >/dev/null 2>&1 || true
    else
        nginx -s stop >/dev/null 2>&1 || true
    fi
}

# 输出两行: conf_path 和 link_path（为空则仅一行加空行）
detect_nginx_site_conf_paths() {
    local domain="$1"
    local main_conf="${HEART_NGINX_ETC_DIR}/nginx.conf"
    local fname="heart-${domain}.conf"

    if [[ -d "${HEART_NGINX_ETC_DIR}/sites-available" && -d "${HEART_NGINX_ETC_DIR}/sites-enabled" ]] && \
       [[ -f "$main_conf" ]] && grep -Eq 'include\s+.*sites-enabled' "$main_conf"; then
        printf '%s\n%s\n' "${HEART_NGINX_ETC_DIR}/sites-available/${fname}" "${HEART_NGINX_ETC_DIR}/sites-enabled/${fname}"
    elif [[ -d "${HEART_NGINX_ETC_DIR}/conf.d" ]] && \
         { [[ ! -f "$main_conf" ]] || grep -Eq 'include\s+.*conf\.d' "$main_conf"; }; then
        printf '%s\n%s\n' "${HEART_NGINX_ETC_DIR}/conf.d/${fname}" ""
    elif [[ -d "${HEART_NGINX_ETC_DIR}/http.d" ]] && \
         [[ -f "$main_conf" ]] && grep -Eq 'include\s+.*http\.d' "$main_conf"; then
        printf '%s\n%s\n' "${HEART_NGINX_ETC_DIR}/http.d/${fname}" ""
    else
        mkdir -p "${HEART_NGINX_ETC_DIR}/conf.d"
        printf '%s\n%s\n' "${HEART_NGINX_ETC_DIR}/conf.d/${fname}" ""
    fi
}

write_nginx_site_http_config() {
    local domain="$1"
    local conf_path="$2"
    local link_path="$3"
    local web_dir="$4"

    local listen_block="    listen 80;"
    if [[ -f /proc/net/if_inet6 ]]; then
        listen_block=$'    listen 80;\n    listen [::]:80;'
    fi

    local conf_dir
    conf_dir="$(dirname "$conf_path")"
    mkdir -p "$conf_dir"

    cat > "$conf_path" <<EOF
# Managed by Heart CLI (https://github.com/VAR7IANT/Heart) - site: ${domain}
server {
${listen_block}
    server_name ${domain};

    root ${web_dir};
    index index.html;

    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types text/plain text/css application/javascript text/javascript image/svg+xml;

    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    location ^~ /.well-known/acme-challenge/ {
        root ${web_dir};
        allow all;
    }

    location ~ /\.(?!well-known) {
        deny all;
    }

    location / {
        add_header Cache-Control "no-cache";
        try_files \$uri \$uri/ =404;
    }
}
EOF

    if [[ -n "$link_path" ]]; then
        ln -sf "$conf_path" "$link_path"
    fi
}

open_firewall_ports() {
    local ports=("$@")
    if [[ ${#ports[@]} -eq 0 ]]; then
        ports=(80 443)
    fi

    if command -v ufw >/dev/null 2>&1; then
        if ufw status 2>/dev/null | grep -qi "Status: active"; then
            info "检测到 UFW 防火墙已启用，正在放行端口: ${ports[*]}..."
            local p
            for p in "${ports[@]}"; do
                ufw allow "${p}/tcp" >/dev/null 2>&1 || true
            done
            ok "UFW 已放行端口: ${ports[*]}"
        fi
    elif command -v firewall-cmd >/dev/null 2>&1; then
        if firewall-cmd --state >/dev/null 2>&1; then
            info "检测到 firewalld 防火墙已启用，正在放行端口: ${ports[*]}..."
            local p
            for p in "${ports[@]}"; do
                firewall-cmd --permanent --add-port="${p}/tcp" >/dev/null 2>&1 || true
            done
            firewall-cmd --reload >/dev/null 2>&1 || true
            ok "firewalld 已放行端口: ${ports[*]}"
        fi
    fi
}

ensure_nginx() {
    local mode="${1:-start}"
    if ! command -v nginx >/dev/null 2>&1; then
        info "未检测到 Nginx，正在自动安装..."
        if ! pkg_install nginx; then
            if ! command -v nginx >/dev/null 2>&1; then
                err "Nginx 安装失败。"
                return 1
            fi
            warn "Nginx 二进制已安装，但系统默认服务未启动（可能因为 80 端口已被其他服务占用）。"
        fi
        CFG_INSTALLED_NGINX="yes"
        save_global_config
    fi

    if [[ "$mode" == "start" ]]; then
        if ! nginx_is_active; then
            if ! nginx_enable_and_start; then
                err "Nginx 启动失败，请检查端口占用或运行 nginx -t 查看原因。"
                return 1
            fi
        fi
        ok "Nginx 已就绪"
    fi
    return 0
}

ensure_certbot() {
    local plugin="${1:-nginx}"
    if command -v certbot >/dev/null 2>&1; then
        if certbot plugins 2>/dev/null | grep -qi "$plugin"; then
            return 0
        fi
    fi
    info "正在安装 Certbot 及 ${plugin} SSL 插件..."
    local pm
    pm="$(detect_pkg_manager)"
    case "$pm" in
        apt)
            pkg_install certbot "python3-certbot-${plugin}" || return 1
            ;;
        dnf|yum)
            if ! pkg_install certbot "python3-certbot-${plugin}" 2>/dev/null; then
                info "尝试启用 EPEL 仓库后安装 Certbot..."
                pkg_install epel-release || true
                pkg_install certbot "python3-certbot-${plugin}" || return 1
            fi
            ;;
        apk)
            pkg_install certbot "certbot-${plugin}" || return 1
            ;;
        pacman)
            pkg_install certbot "certbot-${plugin}" || return 1
            ;;
        *)
            err "无法自动安装 Certbot，请手动安装 certbot 与 ${plugin} 插件"
            return 1
            ;;
    esac
    CFG_INSTALLED_CERTBOT="yes"
    save_global_config
    ok "Certbot 安装完成"
}

check_dns_hint() {
    local domain="$1"
    local server_ipv4="" resolved_ips=""

    if command -v curl >/dev/null 2>&1; then
        server_ipv4="$(curl -4 -fsSL --max-time 4 https://api.ipify.org 2>/dev/null || curl -4 -fsSL --max-time 4 https://ifconfig.me 2>/dev/null || true)"
    fi
    if command -v getent >/dev/null 2>&1; then
        resolved_ips="$(getent ahosts "$domain" 2>/dev/null | awk '{print $1}' | sort -u | tr '\n' ' ' || true)"
    fi

    if [[ -z "$resolved_ips" ]]; then
        warn "暂未解析到域名 ${domain} 的 DNS 记录。"
        warn "请确认已将 ${domain} 的 A/AAAA 记录指向本机 IP${server_ipv4:+ (${server_ipv4})}。"
        return 1
    fi

    if [[ -n "$server_ipv4" ]] && ! grep -qw "$server_ipv4" <<<"$resolved_ips"; then
        warn "域名 ${domain} 当前解析为: ${resolved_ips}"
        warn "本机公网 IPv4 为: ${server_ipv4}（若使用了 Cloudflare 代理橙云，申请证书时建议先切为仅 DNS / 灰云）。"
        return 1
    fi

    ok "DNS 解析校验通过 (${domain} -> ${server_ipv4:-$resolved_ips})"
    return 0
}

setup_https_for_domain() {
    local domain="$1"
    local non_interactive="${2:-no}"
    local plugin="${3:-nginx}"

    if ! check_dns_hint "$domain"; then
        if [[ "$non_interactive" != "yes" ]] && has_tty; then
            local cont=""
            tty_read "DNS 可能尚未生效，是否仍继续尝试申请 HTTPS 证书？[y/N]: " cont
            if [[ ! "$cont" =~ ^[Yy]$ ]]; then
                warn "已跳过 HTTPS 申请，稍后解析生效后可运行 heart ssl ${domain} 补签证书。"
                SITE_HTTPS="no"
                return 0
            fi
        fi
    fi

    if ! ensure_certbot "$plugin"; then
        warn "Certbot 安装失败，保留 HTTP 访问。"
        SITE_HTTPS="no"
        return 1
    fi

    local email=""
    if [[ "$non_interactive" != "yes" ]] && has_tty; then
        tty_read "请输入证书到期提醒邮箱（直接回车跳过）: " email
    fi

    local certbot_args=(
        "--${plugin}"
        -d "$domain"
        --non-interactive
        --agree-tos
        --keep-until-expiring
        --redirect
    )
    if [[ -n "$email" ]]; then
        certbot_args+=(-m "$email")
    else
        certbot_args+=(--register-unsafely-without-email)
    fi

    info "正在为 ${domain} 申请 Let's Encrypt 免费 SSL 证书..."
    if certbot "${certbot_args[@]}"; then
        SITE_HTTPS="yes"
        SITE_CERT_MANAGED="yes"
        if has_systemd; then
            systemctl enable --now certbot.timer >/dev/null 2>&1 || true
        fi
        ok "HTTPS 证书申请成功并已开启自动跳转 HTTPS！"
        return 0
    else
        warn "SSL 证书申请失败（常见原因：域名未解析到本机、云服务器安全组未放行 80 端口、或触发 Let's Encrypt 频控）。"
        warn "当前站点仍可通过 HTTP 访问: http://${domain}"
        warn "排查完成后，可随时运行 heart ssl ${domain} 重新申请 HTTPS 证书。"
        SITE_HTTPS="no"
        return 1
    fi
}

# ==============================================================================
# 清理单个站点的各模式配置（严格隔离，绝不影响其他站点）
# ==============================================================================

remove_site_nginx_config() {
    local domain="${SITE_DOMAIN:-}"
    local paths=()
    [[ -n "$SITE_NGINX_LINK" ]] && paths+=("$SITE_NGINX_LINK")
    [[ -n "$SITE_NGINX_CONF" ]] && paths+=("$SITE_NGINX_CONF")
    if [[ -n "$domain" ]]; then
        paths+=(
            "${HEART_NGINX_ETC_DIR}/sites-enabled/heart-${domain}.conf"
            "${HEART_NGINX_ETC_DIR}/sites-available/heart-${domain}.conf"
            "${HEART_NGINX_ETC_DIR}/conf.d/heart-${domain}.conf"
            "${HEART_NGINX_ETC_DIR}/http.d/heart-${domain}.conf"
        )
    fi

    local p removed=0
    if [[ ${#paths[@]} -gt 0 ]]; then
        for p in "${paths[@]}"; do
            if [[ -e "$p" || -L "$p" ]]; then
                rm -f -- "$p"
                removed=1
            fi
        done
    fi

    if [[ $removed -eq 1 ]] && command -v nginx >/dev/null 2>&1 && nginx_is_active; then
        if nginx -t >/dev/null 2>&1; then
            nginx_reload || true
        else
            warn "移除 ${domain} Nginx 配置后 nginx -t 检测存在其他配置问题，请手动检查 nginx 配置。"
        fi
    fi
}

remove_caddy_block_from_file() {
    local domain="$1"
    local caddyfile="$2"
    [[ -f "$caddyfile" ]] || return 0

    local start_mark="# BEGIN HEART SITE: ${domain}"
    local end_mark="# END HEART SITE: ${domain}"

    if ! grep -Fq "$start_mark" "$caddyfile" && ! grep -q '^# BEGIN HEART MANAGED BLOCK$' "$caddyfile"; then
        return 0
    fi

    local tmp
    tmp="$(mktemp)"
    awk -v domain="$domain" -v start_mark="$start_mark" -v end_mark="$end_mark" '
        BEGIN {
            skip_site = 0
            in_legacy = 0
            legacy_buf = ""
            legacy_matches = 0
            dom_re = domain
            gsub(/\./, "\\.", dom_re)
            dom_pattern = "(^|[/:[:space:]])" dom_re "([[:space:]:{]|$)"
        }
        $0 == start_mark {
            skip_site = 1
            next
        }
        skip_site == 1 {
            if ($0 == end_mark) {
                skip_site = 0
            }
            next
        }
        $0 == "# BEGIN HEART MANAGED BLOCK" {
            in_legacy = 1
            legacy_buf = $0 "\n"
            legacy_matches = (domain == "__LEGACY_ALL__") ? 1 : 0
            next
        }
        in_legacy == 1 {
            legacy_buf = legacy_buf $0 "\n"
            if (domain != "__LEGACY_ALL__" && $0 ~ dom_pattern) {
                legacy_matches = 1
            }
            if ($0 == "# END HEART MANAGED BLOCK") {
                in_legacy = 0
                if (legacy_matches == 0) {
                    printf "%s", legacy_buf
                }
                legacy_buf = ""
                legacy_matches = 0
            }
            next
        }
        {
            lines[++n] = $0
        }
        END {
            if (in_legacy == 1 && legacy_matches == 0) {
                printf "%s", legacy_buf
            }
            while (n > 0 && lines[n] ~ /^[[:space:]]*$/) {
                n--
            }
            for (i = 1; i <= n; i++) {
                print lines[i]
            }
        }
    ' "$caddyfile" > "$tmp"
    mv -f "$tmp" "$caddyfile"
}

remove_site_caddy_config() {
    local caddyfile="${SITE_CADDYFILE:-$HEART_CADDYFILE}"
    [[ -f "$caddyfile" && -n "$SITE_DOMAIN" ]] || return 0
    local before_ck after_ck
    before_ck="$(cksum "$caddyfile")"
    remove_caddy_block_from_file "$SITE_DOMAIN" "$caddyfile"
    after_ck="$(cksum "$caddyfile")"

    if [[ "$before_ck" != "$after_ck" ]] && caddy_is_active; then
        if has_systemd; then
            systemctl reload caddy >/dev/null 2>&1 || caddy reload --config "$caddyfile" >/dev/null 2>&1 || true
        elif command -v caddy >/dev/null 2>&1; then
            caddy reload --config "$caddyfile" >/dev/null 2>&1 || true
        fi
    fi
}

remove_site_apache_config() {
    local domain="${SITE_DOMAIN:-}"
    local candidates=()
    if [[ -n "$SITE_APACHE_CONF" ]]; then
        candidates+=("$SITE_APACHE_CONF")
        candidates+=("${SITE_APACHE_CONF%.conf}-le-ssl.conf")
    fi
    if [[ -n "$domain" ]]; then
        candidates+=(
            "${HEART_APACHE_ETC_DIR}/sites-available/heart-${domain}.conf"
            "${HEART_APACHE_ETC_DIR}/sites-available/heart-${domain}-le-ssl.conf"
            "${HEART_APACHE_ETC_DIR}/sites-enabled/heart-${domain}.conf"
            "${HEART_APACHE_ETC_DIR}/sites-enabled/heart-${domain}-le-ssl.conf"
        )
    fi

    local removed=0 f base
    if [[ ${#candidates[@]} -gt 0 ]]; then
        for f in "${candidates[@]}"; do
            base="$(basename "$f")"
            if [[ -e "$f" || -L "$f" ]]; then
                if command -v a2dissite >/dev/null 2>&1 && [[ "$f" == */sites-available/* ]]; then
                    a2dissite "$base" >/dev/null 2>&1 || true
                fi
                rm -f -- "$f"
                removed=1
            fi
            if [[ "$f" == */sites-available/* ]]; then
                local enabled_link="${HEART_APACHE_ETC_DIR}/sites-enabled/${base}"
                if [[ -e "$enabled_link" || -L "$enabled_link" ]]; then
                    rm -f -- "$enabled_link"
                    removed=1
                fi
            fi
        done
    fi

    if [[ $removed -eq 1 ]] && apache_is_active; then
        if has_systemd; then
            systemctl reload apache2 >/dev/null 2>&1 || true
        elif command -v apache2ctl >/dev/null 2>&1; then
            apache2ctl graceful >/dev/null 2>&1 || true
        fi
    fi
}

remove_site_standalone_service() {
    local unit="${SITE_STANDALONE_UNIT:-}"
    local conf_file="${SITE_STANDALONE_CONF:-}"
    local pidfile="${SITE_STANDALONE_PID:-}"

    if [[ -z "$unit" && -n "$SITE_DOMAIN" ]]; then
        unit="${HEART_STANDALONE_SERVICE_PREFIX}-${SITE_DOMAIN}"
    fi
    if [[ -z "$conf_file" && -n "$SITE_DOMAIN" ]]; then
        conf_file="${HEART_STANDALONE_DIR}/nginx-${SITE_DOMAIN}.conf"
    fi
    if [[ -z "$pidfile" && -n "$SITE_DOMAIN" ]]; then
        pidfile="${HEART_STANDALONE_DIR}/nginx-${SITE_DOMAIN}.pid"
    fi

    if [[ -n "$unit" ]]; then
        local unit_file="${HEART_SYSTEMD_DIR}/${unit}.service"
        if has_systemd && [[ -f "$unit_file" ]]; then
            systemctl stop "$unit" >/dev/null 2>&1 || true
            systemctl disable "$unit" >/dev/null 2>&1 || true
            rm -f -- "$unit_file"
            systemctl daemon-reload >/dev/null 2>&1 || true
        elif [[ -f "$unit_file" ]]; then
            rm -f -- "$unit_file"
        fi
    fi

    if [[ -n "$pidfile" && -f "$pidfile" ]]; then
        local pid
        pid="$(cat "$pidfile" 2>/dev/null || true)"
        if [[ -n "$pid" ]]; then
            kill "$pid" >/dev/null 2>&1 || true
        fi
        rm -f -- "$pidfile"
    fi

    if [[ -n "$conf_file" && -f "$conf_file" ]]; then
        rm -f -- "$conf_file"
    fi
}

cleanup_site_other_modes() {
    local keep_mode="$1"
    if [[ "$keep_mode" != "nginx" ]]; then remove_site_nginx_config; fi
    if [[ "$keep_mode" != "caddy" ]]; then remove_site_caddy_config; fi
    if [[ "$keep_mode" != "apache" ]]; then remove_site_apache_config; fi
    if [[ "$keep_mode" != "standalone" ]]; then remove_site_standalone_service; fi
}

has_other_nginx_sites() {
    local count=0 f base
    for f in "${HEART_NGINX_ETC_DIR}"/sites-enabled/* "${HEART_NGINX_ETC_DIR}"/conf.d/*.conf "${HEART_NGINX_ETC_DIR}"/http.d/*.conf; do
        [[ -e "$f" || -L "$f" ]] || continue
        base="$(basename "$f")"
        case "$base" in
            default|default.conf|heart.conf|heart-*.conf) continue ;;
            *) count=$((count + 1)) ;;
        esac
    done
    [[ $count -gt 0 ]]
}

# ==============================================================================
# 各模式单站点部署实现
# ==============================================================================

deploy_site_via_nginx() {
    local domain="$SITE_DOMAIN"
    local opt_https="$1"
    local non_interactive="$2"

    ensure_nginx start || return 1

    local old_conf="$SITE_NGINX_CONF"
    local old_link="$SITE_NGINX_LINK"

    local new_conf="" new_link=""
    {
        IFS= read -r new_conf || true
        IFS= read -r new_link || true
    } < <(detect_nginx_site_conf_paths "$domain")

    local backup_new="" backup_old="" old_link_target=""
    if [[ -f "$new_conf" ]]; then
        backup_new="$(mktemp)"
        cp -a "$new_conf" "$backup_new"
    fi
    if [[ -n "$old_conf" && "$old_conf" != "$new_conf" && -f "$old_conf" ]]; then
        backup_old="$(mktemp)"
        cp -a "$old_conf" "$backup_old"
        if [[ -n "$old_link" && -L "$old_link" ]]; then
            old_link_target="$(readlink "$old_link" || true)"
            rm -f -- "$old_link"
        fi
        rm -f -- "$old_conf"
    fi

    info "正在生成 Nginx 站点配置 (${new_conf})..."
    write_nginx_site_http_config "$domain" "$new_conf" "$new_link" "$SITE_WEB_DIR"

    if ! nginx -t || ! nginx_reload || ! nginx_is_active; then
        err "Nginx 配置校验或启动/重载失败，正在回滚配置..."
        if [[ -n "$backup_new" && -f "$backup_new" ]]; then
            mv -f "$backup_new" "$new_conf"
        else
            rm -f -- "$new_conf"
            if [[ -n "$new_link" ]]; then
                rm -f -- "$new_link"
            fi
        fi
        if [[ -n "$backup_old" && -f "$backup_old" && -n "$old_conf" ]]; then
            mv -f "$backup_old" "$old_conf"
            if [[ -n "$old_link" && -n "$old_link_target" ]]; then
                ln -sf "$old_link_target" "$old_link"
            fi
        fi
        return 1
    fi
    if [[ -n "$backup_new" ]]; then
        rm -f -- "$backup_new"
    fi
    if [[ -n "$backup_old" ]]; then
        rm -f -- "$backup_old"
    fi

    cleanup_site_other_modes "nginx"
    open_firewall_ports 80 443

    SITE_DEPLOY_MODE="nginx"
    SITE_PORT="80"
    SITE_BIND_ADDR="0.0.0.0"
    SITE_NGINX_CONF="$new_conf"
    SITE_NGINX_LINK="$new_link"
    save_site_config
    ok "Nginx HTTP 配置已生效: http://${SITE_DOMAIN}"

    local want_https="no"
    case "$opt_https" in
        yes) want_https="yes" ;;
        no)  want_https="no" ;;
        ask)
            if has_tty; then
                local ans=""
                tty_read "是否自动为 ${SITE_DOMAIN} 申请免费 HTTPS 证书 (Let's Encrypt)？[Y/n]: " ans
                if [[ -z "$ans" || "$ans" =~ ^[Yy]$ ]]; then
                    want_https="yes"
                fi
            else
                want_https="yes"
            fi
            ;;
    esac

    if [[ "$want_https" == "yes" ]]; then
        setup_https_for_domain "$SITE_DOMAIN" "$non_interactive" "nginx" || true
        save_site_config
    else
        SITE_HTTPS="no"
        save_site_config
    fi

    echo
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
    ok "Heart 部署完成 (Nginx 模式)！"
    printf '  站点域名: %s\n' "$SITE_DOMAIN"
    printf '  部署分支: %b%s%b (%s)\n' "$C_CYAN" "$SITE_BRANCH" "$C_RESET" "${SITE_COMMIT:-unknown}"
    if [[ "$SITE_HTTPS" == "yes" ]]; then
        printf '  访问地址: %bhttps://%s%b\n' "$C_BOLD$C_CYAN" "$SITE_DOMAIN" "$C_RESET"
    else
        printf '  访问地址: %bhttp://%s%b\n' "$C_BOLD$C_CYAN" "$SITE_DOMAIN" "$C_RESET"
    fi
    printf '  站点目录: %s\n' "$SITE_WEB_DIR"
    printf '  配置文件: %s\n' "$SITE_NGINX_CONF"
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
}

deploy_site_via_caddy() {
    local domain="$SITE_DOMAIN"
    local opt_https="$1"
    local caddyfile="$HEART_CADDYFILE"

    if [[ ! -f "$caddyfile" ]]; then
        err "未找到 Caddyfile: ${caddyfile}"
        return 1
    fi

    local site_addr="$domain"
    if [[ "$opt_https" == "no" ]]; then
        site_addr="http://${domain}"
    fi

    local backup
    backup="$(mktemp)"
    cp -a "$caddyfile" "$backup"

    remove_caddy_block_from_file "$domain" "$caddyfile"

    cat >> "$caddyfile" <<EOF

# BEGIN HEART SITE: ${domain}
${site_addr} {
    root * ${SITE_WEB_DIR}
    encode gzip
    header {
        X-Content-Type-Options "nosniff"
        Referrer-Policy "strict-origin-when-cross-origin"
        Cache-Control "no-cache"
    }
    file_server
}
# END HEART SITE: ${domain}
EOF

    if command -v caddy >/dev/null 2>&1; then
        if ! caddy validate --config "$caddyfile" >/dev/null 2>&1; then
            err "Caddy 配置校验失败，正在自动还原原 Caddyfile..."
            mv -f "$backup" "$caddyfile"
            return 1
        fi
    fi

    info "正在重载 Caddy 使配置生效（不会影响你现有的其他站点）..."
    if has_systemd; then
        if ! systemctl reload caddy 2>/dev/null; then
            if ! caddy reload --config "$caddyfile" 2>/dev/null; then
                err "Caddy 重载失败，正在自动还原原 Caddyfile..."
                mv -f "$backup" "$caddyfile"
                return 1
            fi
        fi
    elif command -v caddy >/dev/null 2>&1; then
        if ! caddy reload --config "$caddyfile"; then
            err "Caddy 重载失败，正在自动还原原 Caddyfile..."
            mv -f "$backup" "$caddyfile"
            return 1
        fi
    fi
    rm -f "$backup"

    cleanup_site_other_modes "caddy"

    SITE_DEPLOY_MODE="caddy"
    SITE_CADDYFILE="$caddyfile"
    SITE_PORT="80"
    SITE_BIND_ADDR="0.0.0.0"
    SITE_CERT_MANAGED="no"
    if [[ "$opt_https" == "no" ]]; then
        SITE_HTTPS="no"
    else
        SITE_HTTPS="yes"
    fi
    save_site_config

    echo
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
    ok "Heart 已无缝接入现有 Caddy（不影响其他网站）！"
    printf '  站点域名: %s\n' "$SITE_DOMAIN"
    printf '  部署分支: %b%s%b (%s)\n' "$C_CYAN" "$SITE_BRANCH" "$C_RESET" "${SITE_COMMIT:-unknown}"
    if [[ "$SITE_HTTPS" == "yes" ]]; then
        printf '  访问地址: %bhttps://%s%b (Caddy 自动签发并续签 HTTPS)\n' "$C_BOLD$C_CYAN" "$SITE_DOMAIN" "$C_RESET"
    else
        printf '  访问地址: %bhttp://%s%b\n' "$C_BOLD$C_CYAN" "$SITE_DOMAIN" "$C_RESET"
    fi
    printf '  站点目录: %s\n' "$SITE_WEB_DIR"
    printf '  配置文件: %s\n' "$SITE_CADDYFILE"
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
}

deploy_site_via_apache() {
    local domain="$SITE_DOMAIN"
    local opt_https="$1"
    local non_interactive="$2"

    local avail_dir="${HEART_APACHE_ETC_DIR}/sites-available"
    local conf_name="heart-${domain}.conf"
    local conf_file="${avail_dir}/${conf_name}"
    if [[ ! -d "$avail_dir" ]]; then
        err "未找到 Apache2 站点目录: ${avail_dir}"
        return 1
    fi

    local old_conf="$SITE_APACHE_CONF"
    local backup_new="" backup_old=""
    if [[ -f "$conf_file" ]]; then
        backup_new="$(mktemp)"
        cp -a "$conf_file" "$backup_new"
    fi
    if [[ -n "$old_conf" && "$old_conf" != "$conf_file" && -f "$old_conf" ]]; then
        backup_old="$(mktemp)"
        cp -a "$old_conf" "$backup_old"
        command -v a2dissite >/dev/null 2>&1 && a2dissite "$(basename "$old_conf")" >/dev/null 2>&1 || true
        rm -f -- "$old_conf" "${HEART_APACHE_ETC_DIR}/sites-enabled/$(basename "$old_conf")"
    fi

    info "正在生成 Apache2 虚拟主机配置 (${conf_file})..."
    cat > "$conf_file" <<EOF
# Managed by Heart CLI (https://github.com/VAR7IANT/Heart) - site: ${domain}
<VirtualHost *:80>
    ServerName ${domain}
    DocumentRoot ${SITE_WEB_DIR}

    <Directory ${SITE_WEB_DIR}>
        Options -Indexes +FollowSymLinks
        AllowOverride None
        Require all granted
        <IfModule mod_headers.c>
            Header set Cache-Control "no-cache"
            Header set X-Content-Type-Options "nosniff"
            Header set Referrer-Policy "strict-origin-when-cross-origin"
        </IfModule>
    </Directory>
</VirtualHost>
EOF

    if command -v a2ensite >/dev/null 2>&1; then
        a2ensite "$conf_name" >/dev/null
    else
        ln -sf "$conf_file" "${HEART_APACHE_ETC_DIR}/sites-enabled/${conf_name}"
    fi

    if command -v apache2ctl >/dev/null 2>&1 && ! apache2ctl configtest >/dev/null 2>&1; then
        err "Apache2 配置校验失败，正在回滚..."
        if [[ -n "$backup_new" && -f "$backup_new" ]]; then
            mv -f "$backup_new" "$conf_file"
        else
            command -v a2dissite >/dev/null 2>&1 && a2dissite "$conf_name" >/dev/null 2>&1 || true
            rm -f -- "$conf_file" "${HEART_APACHE_ETC_DIR}/sites-enabled/${conf_name}"
        fi
        if [[ -n "$backup_old" && -f "$backup_old" && -n "$old_conf" ]]; then
            mv -f "$backup_old" "$old_conf"
            command -v a2ensite >/dev/null 2>&1 && a2ensite "$(basename "$old_conf")" >/dev/null 2>&1 || true
        fi
        return 1
    fi
    [[ -n "$backup_new" ]] && rm -f -- "$backup_new"
    [[ -n "$backup_old" ]] && rm -f -- "$backup_old"

    if has_systemd; then
        systemctl reload apache2 || return 1
    elif command -v apache2ctl >/dev/null 2>&1; then
        apache2ctl graceful || return 1
    fi

    cleanup_site_other_modes "apache"

    SITE_DEPLOY_MODE="apache"
    SITE_APACHE_CONF="$conf_file"
    SITE_PORT="80"
    SITE_BIND_ADDR="0.0.0.0"
    save_site_config
    ok "Apache2 HTTP 配置已生效: http://${SITE_DOMAIN}"

    local want_https="no"
    case "$opt_https" in
        yes) want_https="yes" ;;
        no)  want_https="no" ;;
        ask)
            if has_tty; then
                local ans=""
                tty_read "是否自动为 ${SITE_DOMAIN} 申请免费 HTTPS 证书 (Let's Encrypt)？[Y/n]: " ans
                if [[ -z "$ans" || "$ans" =~ ^[Yy]$ ]]; then
                    want_https="yes"
                fi
            else
                want_https="yes"
            fi
            ;;
    esac

    if [[ "$want_https" == "yes" ]]; then
        setup_https_for_domain "$SITE_DOMAIN" "$non_interactive" "apache" || true
        save_site_config
    else
        SITE_HTTPS="no"
        save_site_config
    fi

    echo
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
    ok "Heart 已无缝接入现有 Apache2（不影响其他网站）！"
    printf '  站点域名: %s\n' "$SITE_DOMAIN"
    printf '  部署分支: %b%s%b (%s)\n' "$C_CYAN" "$SITE_BRANCH" "$C_RESET" "${SITE_COMMIT:-unknown}"
    if [[ "$SITE_HTTPS" == "yes" ]]; then
        printf '  访问地址: %bhttps://%s%b\n' "$C_BOLD$C_CYAN" "$SITE_DOMAIN" "$C_RESET"
    else
        printf '  访问地址: %bhttp://%s%b\n' "$C_BOLD$C_CYAN" "$SITE_DOMAIN" "$C_RESET"
    fi
    printf '  站点目录: %s\n' "$SITE_WEB_DIR"
    printf '  配置文件: %s\n' "$SITE_APACHE_CONF"
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
}

deploy_site_via_standalone() {
    local domain="$SITE_DOMAIN"
    local port="$1"
    local bind_addr="$2"

    if ! validate_port "$port"; then
        err "无效端口号: ${port}"
        return 1
    fi
    if [[ "$port" == "80" || "$port" == "443" ]]; then
        err "独立端口模式请使用非 80/443 的自定义端口（例如 8080）。"
        return 1
    fi

    if is_port_used_by_other_site "$port" "$domain"; then
        err "端口 ${port} 已被 Heart 的其他独立端口站点占用，请更换其他端口。"
        return 1
    fi
    if detect_port_owner "$port"; then
        if [[ "$SITE_DEPLOY_MODE" != "standalone" || "$SITE_PORT" != "$port" ]]; then
            err "端口 ${port} 已被占用: ${PORT_OWNER_SUMMARY}，请更换其他端口。"
            return 1
        fi
    fi

    ensure_nginx binary-only || return 1

    local nginx_bin
    nginx_bin="$(command -v nginx)"
    mkdir -p "$HEART_STANDALONE_DIR" "$HEART_CONFIG_DIR"

    local unit_name="${HEART_STANDALONE_SERVICE_PREFIX}-${domain}"
    local conf_file="${HEART_STANDALONE_DIR}/nginx-${domain}.conf"
    local pidfile="${HEART_STANDALONE_DIR}/nginx-${domain}.pid"
    local err_log="${HEART_LOG_DIR}/heart-nginx-${domain}-error.log"

    local listen_line="        listen ${bind_addr}:${port};"
    if [[ "$bind_addr" == "0.0.0.0" ]]; then
        listen_line="        listen ${port};"
    fi

    cat > "$conf_file" <<EOF
# Managed by Heart CLI (Standalone Custom Port Mode) - site: ${domain}
worker_processes auto;
pid ${pidfile};
error_log ${err_log} warn;

events {
    worker_connections 512;
}

http {
    default_type application/octet-stream;
    types {
        text/html              html htm;
        text/css               css;
        application/javascript js mjs;
        image/svg+xml          svg;
        image/png              png;
        image/x-icon           ico;
        application/json       json;
    }

    sendfile on;
    keepalive_timeout 65;
    access_log off;

    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types text/plain text/css application/javascript text/javascript image/svg+xml;

    server {
${listen_line}
        server_name ${domain} _;

        root ${SITE_WEB_DIR};
        index index.html;

        add_header X-Content-Type-Options "nosniff" always;
        add_header Referrer-Policy "strict-origin-when-cross-origin" always;

        location ~ /\. {
            deny all;
        }

        location / {
            add_header Cache-Control "no-cache";
            try_files \$uri \$uri/ =404;
        }
    }
}
EOF

    if ! "$nginx_bin" -t -c "$conf_file"; then
        err "独立端口 Nginx 配置校验失败。"
        rm -f -- "$conf_file"
        return 1
    fi

    # 若之前使用过旧版 unit/pidfile，先安全停掉
    if [[ -n "$SITE_STANDALONE_UNIT" && "$SITE_STANDALONE_UNIT" != "$unit_name" ]] || \
       [[ -n "$SITE_STANDALONE_PID" && "$SITE_STANDALONE_PID" != "$pidfile" ]]; then
        remove_site_standalone_service
    fi

    cleanup_site_other_modes "standalone"

    if has_systemd; then
        local unit_file="${HEART_SYSTEMD_DIR}/${unit_name}.service"
        cat > "$unit_file" <<EOF
[Unit]
Description=Heart Standalone Static Web Service (${domain} on port ${port})
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=${nginx_bin} -c ${conf_file} -g "daemon off;"
ExecReload=/bin/kill -HUP \$MAINPID
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
        systemctl daemon-reload
        systemctl enable "$unit_name" >/dev/null 2>&1 || true
        if ! systemctl restart "$unit_name"; then
            err "独立服务 ${unit_name} 启动失败！"
            return 1
        fi
    else
        if [[ -f "$pidfile" ]]; then
            local old_pid
            old_pid="$(cat "$pidfile" 2>/dev/null || true)"
            if [[ -n "$old_pid" ]]; then
                kill "$old_pid" >/dev/null 2>&1 || true
                sleep 0.2
            fi
        fi
        "$nginx_bin" -c "$conf_file" || return 1
    fi

    if ! site_standalone_is_active "$unit_name" "$pidfile"; then
        err "独立服务未能正常运行，请检查端口 ${port} 或 ${err_log}。"
        return 1
    fi

    if [[ "$bind_addr" == "0.0.0.0" ]]; then
        open_firewall_ports "$port"
    fi

    SITE_DEPLOY_MODE="standalone"
    SITE_PORT="$port"
    SITE_BIND_ADDR="$bind_addr"
    SITE_STANDALONE_CONF="$conf_file"
    SITE_STANDALONE_UNIT="$unit_name"
    SITE_STANDALONE_PID="$pidfile"
    SITE_HTTPS="no"
    SITE_CERT_MANAGED="no"
    save_site_config

    echo
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
    ok "Heart 已在独立端口启动（完全不影响现有 80/443 网站）！"
    printf '  站点域名: %s\n' "$SITE_DOMAIN"
    printf '  部署分支: %b%s%b (%s)\n' "$C_CYAN" "$SITE_BRANCH" "$C_RESET" "${SITE_COMMIT:-unknown}"
    if [[ "$bind_addr" == "127.0.0.1" ]]; then
        printf '  本地监听: %bhttp://127.0.0.1:%s%b\n' "$C_BOLD$C_CYAN" "$SITE_PORT" "$C_RESET"
    else
        printf '  访问地址: %bhttp://%s:%s%b\n' "$C_BOLD$C_CYAN" "$SITE_DOMAIN" "$SITE_PORT" "$C_RESET"
    fi
    printf '  站点目录: %s\n' "$SITE_WEB_DIR"
    printf '  反代目标: http://127.0.0.1:%s\n' "$SITE_PORT"
    printf '%b--------------------------------------------------%b\n' "$C_DIM" "$C_RESET"
    echo "  如需用你现有的反代/面板绑定 https://${SITE_DOMAIN}，直接反代到："
    echo "    http://127.0.0.1:${SITE_PORT}"
    echo "  或直接建静态站点指向目录：${SITE_WEB_DIR}"
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
}

deploy_site_via_static() {
    cleanup_site_other_modes "static"

    SITE_DEPLOY_MODE="static"
    SITE_PORT="80"
    SITE_BIND_ADDR="0.0.0.0"
    SITE_HTTPS="no"
    SITE_CERT_MANAGED="no"
    save_site_config

    echo
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
    ok "Heart 静态站点文件已就绪（不影响现有 Web 服务）！"
    printf '  目标域名: %b%s%b\n' "$C_BOLD$C_CYAN" "$SITE_DOMAIN" "$C_RESET"
    printf '  部署分支: %b%s%b (%s)\n' "$C_CYAN" "$SITE_BRANCH" "$C_RESET" "${SITE_COMMIT:-unknown}"
    printf '  站点目录: %b%s%b\n' "$C_BOLD$C_CYAN" "$SITE_WEB_DIR" "$C_RESET"
    printf '%b--------------------------------------------------%b\n' "$C_DIM" "$C_RESET"
    echo "  在你现有的网站面板（1Panel / 宝塔 / OpenResty / Nginx / Caddy）中新增静态站点："
    echo "    域名: ${SITE_DOMAIN}"
    echo "    根目录: ${SITE_WEB_DIR}"
    echo "  之后执行 heart update 或 heart switch 仍可一键同步/切换分支。"
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
}

# ==============================================================================
# 交互式站点选择辅助函数
# ==============================================================================

# 返回码: 0=已选（结果写入 out_var），1=无已部署站点，2=用户取消
prompt_select_site() {
    local prompt_title="${1:-请选择要操作的域名站点}"
    local out_var="$2"

    local domains=() d
    while IFS= read -r d; do
        [[ -n "$d" ]] && domains+=("$d")
    done < <(list_site_domains)

    if [[ ${#domains[@]} -eq 0 ]]; then
        warn "当前尚未部署任何域名站点。"
        return 1
    fi

    if [[ ${#domains[@]} -eq 1 ]]; then
        printf -v "$out_var" '%s' "${domains[0]}"
        return 0
    fi

    echo
    info "${prompt_title}："
    local i
    for ((i = 0; i < ${#domains[@]}; i++)); do
        load_site_config "${domains[$i]}"
        printf '  %b%2d.%b %-24s %b[%s @ %s]%b  (%s)\n' \
            "$C_CYAN" "$((i + 1))" "$C_RESET" "$SITE_DOMAIN" \
            "$C_GREEN" "$SITE_BRANCH" "${SITE_COMMIT:-unknown}" "$C_RESET" \
            "${SITE_DEPLOY_MODE:-nginx}"
    done

    while true; do
        local choice=""
        tty_read "请输入编号 [1-${#domains[@]}] 或输入域名 (q 取消): " choice
        choice="$(printf '%s' "$choice" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
        if [[ "$choice" == "q" || "$choice" == "Q" || -z "$choice" ]]; then
            return 2
        fi
        if [[ "$choice" =~ ^[0-9]+$ ]]; then
            if (( choice >= 1 && choice <= ${#domains[@]} )); then
                printf -v "$out_var" '%s' "${domains[$((choice - 1))]}"
                return 0
            fi
            err "编号超出范围，请输入 1-${#domains[@]}。"
            continue
        fi
        choice="$(normalize_domain "$choice")"
        if site_exists "$choice"; then
            printf -v "$out_var" '%s' "$choice"
            return 0
        fi
        err "未找到已部署站点: ${choice}"
    done
}

# ==============================================================================
# 子命令实现
# ==============================================================================

cmd_deploy() {
    require_root deploy "$@"
    load_global_config

    local input_domain=""
    local opt_branch=""
    local opt_https="ask"
    local non_interactive="no"
    local opt_mode=""
    local opt_port=""
    local opt_bind="0.0.0.0"
    local explicit_server_opts="no"

    while [[ $# -gt 0 ]]; do
        case "$1" in
            -b|--branch)
                [[ $# -lt 2 ]] && { err "参数 $1 需要指定分支名"; return 1; }
                opt_branch="$2"
                shift 2
                ;;
            --no-https|--http-only)
                opt_https="no"
                explicit_server_opts="yes"
                shift
                ;;
            --https)
                opt_https="yes"
                explicit_server_opts="yes"
                shift
                ;;
            -y|--yes)
                non_interactive="yes"
                [[ "$opt_https" == "ask" ]] && opt_https="yes"
                shift
                ;;
            --mode)
                [[ $# -lt 2 ]] && { err "参数 --mode 需要值 (nginx/caddy/apache/standalone/static)"; return 1; }
                opt_mode="$2"
                explicit_server_opts="yes"
                shift 2
                ;;
            --port)
                [[ $# -lt 2 ]] && { err "参数 --port 需要端口号"; return 1; }
                opt_port="$2"
                [[ -z "$opt_mode" && "$opt_port" != "80" ]] && opt_mode="standalone"
                explicit_server_opts="yes"
                shift 2
                ;;
            --bind)
                [[ $# -lt 2 ]] && { err "参数 --bind 需要监听地址"; return 1; }
                opt_bind="$2"
                explicit_server_opts="yes"
                shift 2
                ;;
            -*)
                err "未知参数: $1"
                return 1
                ;;
            *)
                input_domain="$1"
                shift
                ;;
        esac
    done

    if [[ -n "$opt_mode" ]]; then
        case "$opt_mode" in
            nginx|caddy|apache|standalone|static) ;;
            *) err "不支持的部署模式: ${opt_mode}（可选: nginx, caddy, apache, standalone, static）"; return 1 ;;
        esac
    fi
    if [[ -n "$opt_port" ]] && ! validate_port "$opt_port"; then
        err "无效端口号: ${opt_port}"
        return 1
    fi

    echo
    printf '%b=== 部署域名与分支 ===%b\n' "$C_BOLD$C_MAGENTA" "$C_RESET"

    local existing_domains=() d
    while IFS= read -r d; do
        [[ -n "$d" ]] && existing_domains+=("$d")
    done < <(list_site_domains)

    if [[ -z "$input_domain" ]]; then
        if ! has_tty; then
            err "非交互环境下请传入域名，例如: heart deploy love.example.com --branch main"
            return 1
        fi
        if [[ ${#existing_domains[@]} -gt 0 ]]; then
            info "当前已部署域名："
            for d in "${existing_domains[@]}"; do
                load_site_config "$d"
                printf '  - %-24s [%s @ %s] (%s)\n' "$SITE_DOMAIN" "$SITE_BRANCH" "${SITE_COMMIT:-unknown}" "${SITE_DEPLOY_MODE:-nginx}"
            done
            echo "提示：输入新域名将新增独立站点；输入已有域名可更新其分支或重新配置。"
        fi
        while true; do
            tty_read "请输入要部署的域名（例如 love.example.com，输入 q 取消）: " input_domain
            if [[ "$input_domain" == "q" || "$input_domain" == "Q" ]]; then
                info "已取消部署。"
                return 0
            fi
            input_domain="$(normalize_domain "$input_domain")"
            if validate_domain "$input_domain"; then
                break
            fi
            err "域名格式无效，请输入合法域名（例如 love.example.com）"
        done
    else
        input_domain="$(normalize_domain "$input_domain")"
        if ! validate_domain "$input_domain"; then
            err "域名格式无效: ${input_domain}"
            return 1
        fi
    fi

    local is_existing="no"
    local web_dir_existed="no"
    if site_exists "$input_domain"; then
        is_existing="yes"
        load_site_config "$input_domain"
    else
        reset_site_vars
        SITE_DOMAIN="$input_domain"
        SITE_BRANCH="$CFG_CLI_BRANCH"
        SITE_WEB_DIR="${HEART_SITES_WEB_ROOT}/${input_domain}"
    fi
    [[ -d "$SITE_WEB_DIR" ]] && web_dir_existed="yes"

    # 确定目标分支
    local target_branch=""
    if [[ -n "$opt_branch" ]]; then
        if ! validate_branch_name "$opt_branch"; then
            err "分支名格式无效: ${opt_branch}"
            return 1
        fi
        target_branch="$opt_branch"
    elif [[ "$non_interactive" != "yes" ]] && has_tty; then
        local rc=0
        prompt_select_branch "$SITE_BRANCH" target_branch || rc=$?
        if [[ $rc -ne 0 ]]; then
            info "已取消部署。"
            return 0
        fi
    else
        target_branch="$SITE_BRANCH"
    fi

    # 已有站点且未显式传入服务器/模式参数时，优先保留现有 Web/SSL 配置仅切换/同步分支
    if [[ "$is_existing" == "yes" && "$explicit_server_opts" == "no" ]]; then
        local keep_existing="yes"
        if [[ "$non_interactive" != "yes" ]] && has_tty; then
            local ans=""
            tty_read "检测到域名 ${SITE_DOMAIN} 已部署（模式: ${SITE_DEPLOY_MODE}，原分支: ${SITE_BRANCH}），是否保留现有 Web/SSL 配置仅部署分支 '${target_branch}'？[Y/n]: " ans
            if [[ "$ans" =~ ^[Nn]$ ]]; then
                keep_existing="no"
            fi
        fi

        if [[ "$keep_existing" == "yes" ]]; then
            fetch_and_sync_branch "$target_branch" "$SITE_WEB_DIR" || return 1
            SITE_BRANCH="$target_branch"
            SITE_COMMIT="$LAST_SYNC_COMMIT"
            SITE_COMMIT_DATE="$LAST_SYNC_DATE"
            save_site_config

            echo
            printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
            ok "站点分支更新完成（保留原 Web/SSL 配置）！"
            printf '  站点域名: %s\n' "$SITE_DOMAIN"
            printf '  当前分支: %b%s%b (%s)\n' "$C_CYAN" "$SITE_BRANCH" "$C_RESET" "$SITE_COMMIT"
            printf '  访问地址: %b%s%b\n' "$C_BOLD$C_CYAN" "$(get_site_access_url)" "$C_RESET"
            printf '  站点目录: %s\n' "$SITE_WEB_DIR"
            printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
            return 0
        fi
    fi

    # 先拉取并校验目标分支文件，再修改 Web 服务配置
    fetch_and_sync_branch "$target_branch" "$SITE_WEB_DIR" || return 1
    SITE_BRANCH="$target_branch"
    SITE_COMMIT="$LAST_SYNC_COMMIT"
    SITE_COMMIT_DATE="$LAST_SYNC_DATE"

    # 若未显式指定部署模式，自动检测 80 端口占用并选择共存方案
    if [[ -z "$opt_mode" ]]; then
        if is_port_80_conflict; then
            echo
            warn "检测到 80 端口已被其他服务占用，为保护你现有的网站，不会强行覆盖或停止它们！"
            printf '  占用进程 : %b%s%b\n' "$C_BOLD$C_YELLOW" "$PORT_OWNER_SUMMARY" "$C_RESET"
            echo

            if [[ "$non_interactive" == "yes" ]] || ! has_tty; then
                if [[ "$PORT_OWNER_PROC" == "caddy" && -f "$HEART_CADDYFILE" ]]; then
                    info "非交互模式自动选择无缝接入现有 Caddy..."
                    opt_mode="caddy"
                elif [[ "$PORT_OWNER_PROC" == "apache2" && -d "${HEART_APACHE_ETC_DIR}/sites-available" ]]; then
                    info "非交互模式自动选择无缝接入现有 Apache2..."
                    opt_mode="apache"
                else
                    err "80 端口已被 ${PORT_OWNER_SUMMARY} 占用，无法启动系统 Nginx。"
                    echo "请使用自定义端口模式：heart deploy ${SITE_DOMAIN} --branch ${SITE_BRANCH} --port $(suggest_free_port)" >&2
                    echo "或仅静态文件模式：    heart deploy ${SITE_DOMAIN} --branch ${SITE_BRANCH} --mode static" >&2
                    if [[ "$is_existing" == "no" && "$web_dir_existed" == "no" ]]; then
                        safe_rm_site_web_dir "$SITE_WEB_DIR" "$SITE_DOMAIN" || true
                    fi
                    return 1
                fi
            else
                local can_caddy="no" can_apache="no"
                [[ "$PORT_OWNER_PROC" == "caddy" && -f "$HEART_CADDYFILE" ]] && can_caddy="yes"
                [[ "$PORT_OWNER_PROC" == "apache2" && -d "${HEART_APACHE_ETC_DIR}/sites-available" ]] && can_apache="yes"

                echo "请选择共存部署方式："
                if [[ "$can_caddy" == "yes" ]]; then
                    printf '  %b1.%b [推荐] 直接接入现有 Caddy（自动配置域名与 HTTPS，不影响其他站点）\n' "$C_GREEN" "$C_RESET"
                    printf '  %b2.%b 独立端口模式（启动隔离服务监听自定义端口，如 %s，供反代或直连）\n' "$C_CYAN" "$C_RESET" "$(suggest_free_port)"
                    printf '  %b3.%b 仅静态文件模式（同步到 %s，由你自己在现有面板/配置中挂载）\n' "$C_BLUE" "$C_RESET" "$SITE_WEB_DIR"
                    printf '  %b0.%b 取消部署\n' "$C_DIM" "$C_RESET"
                    local mchoice=""
                    tty_read "请输入选项 [1-3, 0取消，默认 1]: " mchoice
                    case "${mchoice:-1}" in
                        1) opt_mode="caddy" ;;
                        2) opt_mode="standalone" ;;
                        3) opt_mode="static" ;;
                        0|q|Q)
                            info "已取消部署。"
                            [[ "$is_existing" == "no" && "$web_dir_existed" == "no" ]] && safe_rm_site_web_dir "$SITE_WEB_DIR" "$SITE_DOMAIN" || true
                            return 0
                            ;;
                        *)
                            err "无效选项。"
                            [[ "$is_existing" == "no" && "$web_dir_existed" == "no" ]] && safe_rm_site_web_dir "$SITE_WEB_DIR" "$SITE_DOMAIN" || true
                            return 1
                            ;;
                    esac
                elif [[ "$can_apache" == "yes" ]]; then
                    printf '  %b1.%b [推荐] 直接接入现有 Apache2（新增独立虚拟主机 + HTTPS，不影响其他站点）\n' "$C_GREEN" "$C_RESET"
                    printf '  %b2.%b 独立端口模式（启动隔离服务监听自定义端口，如 %s，供反代或直连）\n' "$C_CYAN" "$C_RESET" "$(suggest_free_port)"
                    printf '  %b3.%b 仅静态文件模式（同步到 %s，由你自己在现有面板/配置中挂载）\n' "$C_BLUE" "$C_RESET" "$SITE_WEB_DIR"
                    printf '  %b0.%b 取消部署\n' "$C_DIM" "$C_RESET"
                    local mchoice=""
                    tty_read "请输入选项 [1-3, 0取消，默认 1]: " mchoice
                    case "${mchoice:-1}" in
                        1) opt_mode="apache" ;;
                        2) opt_mode="standalone" ;;
                        3) opt_mode="static" ;;
                        0|q|Q)
                            info "已取消部署。"
                            [[ "$is_existing" == "no" && "$web_dir_existed" == "no" ]] && safe_rm_site_web_dir "$SITE_WEB_DIR" "$SITE_DOMAIN" || true
                            return 0
                            ;;
                        *)
                            err "无效选项。"
                            [[ "$is_existing" == "no" && "$web_dir_existed" == "no" ]] && safe_rm_site_web_dir "$SITE_WEB_DIR" "$SITE_DOMAIN" || true
                            return 1
                            ;;
                    esac
                else
                    printf '  %b1.%b [推荐] 独立端口模式（启动隔离服务监听自定义端口，如 %s，不占用 80/443）\n' "$C_GREEN" "$C_RESET" "$(suggest_free_port)"
                    printf '  %b2.%b 仅静态文件模式（同步到 %s，直接在 1Panel/宝塔/OpenResty/反代 中绑定该目录）\n' "$C_CYAN" "$C_RESET" "$SITE_WEB_DIR"
                    printf '  %b0.%b 取消部署\n' "$C_DIM" "$C_RESET"
                    local mchoice=""
                    tty_read "请输入选项 [1-2, 0取消，默认 1]: " mchoice
                    case "${mchoice:-1}" in
                        1) opt_mode="standalone" ;;
                        2) opt_mode="static" ;;
                        0|q|Q)
                            info "已取消部署。"
                            [[ "$is_existing" == "no" && "$web_dir_existed" == "no" ]] && safe_rm_site_web_dir "$SITE_WEB_DIR" "$SITE_DOMAIN" || true
                            return 0
                            ;;
                        *)
                            err "无效选项。"
                            [[ "$is_existing" == "no" && "$web_dir_existed" == "no" ]] && safe_rm_site_web_dir "$SITE_WEB_DIR" "$SITE_DOMAIN" || true
                            return 1
                            ;;
                    esac
                fi
            fi
        else
            opt_mode="nginx"
        fi
    fi

    local deploy_rc=0
    case "$opt_mode" in
        nginx)
            deploy_site_via_nginx "$opt_https" "$non_interactive" || deploy_rc=$?
            ;;
        caddy)
            deploy_site_via_caddy "$opt_https" || deploy_rc=$?
            ;;
        apache)
            deploy_site_via_apache "$opt_https" "$non_interactive" || deploy_rc=$?
            ;;
        standalone)
            if [[ -z "$opt_port" ]]; then
                local default_port
                if [[ "$SITE_DEPLOY_MODE" == "standalone" && -n "$SITE_PORT" && "$SITE_PORT" != "80" ]]; then
                    default_port="$SITE_PORT"
                else
                    default_port="$(suggest_free_port)"
                fi
                if [[ "$non_interactive" != "yes" ]] && has_tty; then
                    while true; do
                        tty_read "请输入 Heart 独立监听端口（默认 ${default_port}）: " opt_port
                        [[ -z "$opt_port" ]] && opt_port="$default_port"
                        if validate_port "$opt_port" && [[ "$opt_port" != "80" && "$opt_port" != "443" ]]; then
                            break
                        fi
                        err "请输入 1-65535 之间且不为 80/443 的端口号。"
                    done
                    local bind_ans=""
                    tty_read "是否仅监听本机 127.0.0.1（仅给本机反代访问，不对外暴露端口）？[y/N]: " bind_ans
                    if [[ "$bind_ans" =~ ^[Yy]$ ]]; then
                        opt_bind="127.0.0.1"
                    else
                        opt_bind="0.0.0.0"
                    fi
                else
                    opt_port="$default_port"
                fi
            fi
            deploy_site_via_standalone "$opt_port" "$opt_bind" || deploy_rc=$?
            ;;
        static)
            deploy_site_via_static || deploy_rc=$?
            ;;
    esac

    if [[ $deploy_rc -ne 0 ]]; then
        if [[ "$is_existing" == "no" && "$web_dir_existed" == "no" ]]; then
            safe_rm_site_web_dir "$SITE_WEB_DIR" "$SITE_DOMAIN" || true
        fi
        return $deploy_rc
    fi
}

cmd_switch() {
    require_root switch "$@"
    load_global_config

    local input_domain="${1:-}"
    local input_branch="${2:-}"

    echo
    printf '%b=== 切换域名部署分支 ===%b\n' "$C_BOLD$C_MAGENTA" "$C_RESET"

    if [[ -z "$input_domain" ]]; then
        if ! has_tty; then
            err "非交互环境下请传入域名和分支，例如: heart switch love.example.com main"
            return 1
        fi
        local rc=0
        prompt_select_site "请选择要切换分支的域名" input_domain || rc=$?
        if [[ $rc -ne 0 ]]; then
            [[ $rc -eq 2 ]] && info "已取消操作。"
            return 0
        fi
    else
        input_domain="$(normalize_domain "$input_domain")"
        if ! site_exists "$input_domain"; then
            err "未找到已部署域名 '${input_domain}'（可先使用 heart deploy ${input_domain} 部署）。"
            return 1
        fi
    fi

    load_site_config "$input_domain" || { err "读取站点配置失败: ${input_domain}"; return 1; }
    local old_branch="$SITE_BRANCH"
    local old_commit="$SITE_COMMIT"

    info "当前站点: ${SITE_DOMAIN}（当前分支: ${old_branch} @ ${old_commit:-unknown}，模式: ${SITE_DEPLOY_MODE}）"

    local target_branch=""
    if [[ -n "$input_branch" ]]; then
        if ! validate_branch_name "$input_branch"; then
            err "分支名格式无效: ${input_branch}"
            return 1
        fi
        target_branch="$input_branch"
    elif has_tty; then
        local rc=0
        prompt_select_branch "$old_branch" target_branch || rc=$?
        if [[ $rc -ne 0 ]]; then
            info "已取消切换。"
            return 0
        fi
    else
        err "非交互环境下请传入目标分支名，例如: heart switch ${SITE_DOMAIN} main"
        return 1
    fi

    fetch_and_sync_branch "$target_branch" "$SITE_WEB_DIR" || return 1

    SITE_BRANCH="$target_branch"
    SITE_COMMIT="$LAST_SYNC_COMMIT"
    SITE_COMMIT_DATE="$LAST_SYNC_DATE"
    save_site_config

    echo
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
    ok "分支切换成功！"
    printf '  站点域名: %s\n' "$SITE_DOMAIN"
    printf '  分支变更: %s (%s) -> %b%s%b (%s)\n' \
        "$old_branch" "${old_commit:-无}" "$C_BOLD$C_CYAN" "$SITE_BRANCH" "$C_RESET" "$SITE_COMMIT"
    printf '  访问地址: %b%s%b\n' "$C_CYAN" "$(get_site_access_url)" "$C_RESET"
    printf '  站点目录: %s\n' "$SITE_WEB_DIR"
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
}

cmd_branches() {
    load_global_config

    echo
    printf '%b=== 远程仓库可用分支列表 ===%b\n' "$C_BOLD$C_MAGENTA" "$C_RESET"
    printf '  仓库地址: %s\n' "$CFG_REPO_URL"
    echo

    local branch_names=() branch_hashes=() sha bname
    while IFS=$'\t' read -r sha bname; do
        [[ -z "$bname" ]] && continue
        branch_hashes+=("$sha")
        branch_names+=("$bname")
    done < <(list_remote_branches || true)

    if [[ ${#branch_names[@]} -eq 0 ]]; then
        err "无法获取远程仓库分支列表，请检查网络连接或仓库地址: ${CFG_REPO_URL}"
        return 1
    fi

    local domains=() d
    while IFS= read -r d; do
        [[ -n "$d" ]] && domains+=("$d")
    done < <(list_site_domains)

    local i used_by
    for ((i = 0; i < ${#branch_names[@]}; i++)); do
        used_by=""
        if [[ ${#domains[@]} -gt 0 ]]; then
            for d in "${domains[@]}"; do
                load_site_config "$d"
                if [[ "$SITE_BRANCH" == "${branch_names[$i]}" ]]; then
                    used_by+="${used_by:+, }${d}"
                fi
            done
        fi
        local tags=""
        if [[ "${branch_names[$i]}" == "$CFG_CLI_BRANCH" ]]; then
            tags+=" [CLI 默认]"
        fi
        if [[ -n "$used_by" ]]; then
            tags+="  <-- 部署域名: ${used_by}"
        fi
        printf '  %b%-32s%b (%s)%b\n' \
            "$C_CYAN" "${branch_names[$i]}" "$C_RESET" "${branch_hashes[$i]}" "${C_GREEN}${tags}${C_RESET}"
    done
    echo
}

cmd_ssl() {
    require_root ssl "$@"
    load_global_config

    local input_domain="${1:-}"
    if [[ -z "$input_domain" ]]; then
        if ! has_tty; then
            local n
            n="$(count_sites)"
            if [[ "$n" -eq 1 ]]; then
                input_domain="$(list_site_domains | head -n 1)"
            else
                err "非交互环境下请指定域名，例如: heart ssl love.example.com"
                return 1
            fi
        else
            local rc=0
            prompt_select_site "请选择要申请/续签 SSL 证书的域名" input_domain || rc=$?
            if [[ $rc -ne 0 ]]; then
                return 0
            fi
        fi
    else
        input_domain="$(normalize_domain "$input_domain")"
        if ! site_exists "$input_domain"; then
            err "未找到已部署域名: ${input_domain}"
            return 1
        fi
    fi

    load_site_config "$input_domain" || return 1

    echo
    printf '%b=== 申请 / 续签 SSL 证书 (%s) ===%b\n' "$C_BOLD$C_MAGENTA" "$SITE_DOMAIN" "$C_RESET"

    case "${SITE_DEPLOY_MODE:-nginx}" in
        caddy)
            info "当前为 Caddy 模式，Caddy 会自动签发和续签 ${SITE_DOMAIN} 的 HTTPS 证书，无需手动操作。"
            if ! caddy_is_active; then
                warn "检测到 Caddy 未运行，请检查 systemctl status caddy。"
                return 1
            fi
            ok "Caddy 运行正常。"
            return 0
            ;;
        standalone|static)
            warn "当前为 ${SITE_DEPLOY_MODE} 模式（不占用 80/443 端口），HTTPS 证书应由你现有的前端反代 / 面板（1Panel / 宝塔 / Caddy / Nginx）负责签发。"
            return 0
            ;;
        apache)
            if ! apache_is_active; then
                err "Apache2 未运行，请先检查 Apache2 服务状态。"
                return 1
            fi
            if [[ "$SITE_HTTPS" == "yes" ]] && command -v certbot >/dev/null 2>&1 && [[ -d "/etc/letsencrypt/live/${SITE_DOMAIN}" ]]; then
                info "检测到已有证书，正在执行 certbot renew..."
                if certbot renew --cert-name "$SITE_DOMAIN"; then
                    has_systemd && systemctl reload apache2 >/dev/null 2>&1 || true
                    ok "证书续签检查完成！"
                    return 0
                fi
            fi
            setup_https_for_domain "$SITE_DOMAIN" "no" "apache"
            save_site_config
            ;;
        nginx|*)
            if is_port_80_conflict; then
                err "80 端口当前被 ${PORT_OWNER_SUMMARY} 占用，系统 Nginx 无法启动，Certbot HTTP-01 无法签发证书。"
                warn "请重新运行 heart deploy ${SITE_DOMAIN} --branch ${SITE_BRANCH}，选择与现有 Web 服务共存的模式（Caddy / Apache / 独立端口 / 静态目录）。"
                return 1
            fi
            if ! nginx_is_active; then
                info "Nginx 未运行，尝试启动 Nginx..."
                if ! nginx_enable_and_start || ! nginx_is_active; then
                    err "Nginx 启动失败，无法继续申请 SSL 证书。"
                    return 1
                fi
            fi
            if [[ "$SITE_HTTPS" == "yes" ]] && command -v certbot >/dev/null 2>&1 && [[ -d "/etc/letsencrypt/live/${SITE_DOMAIN}" ]]; then
                info "检测到已有证书，正在执行 certbot renew..."
                if certbot renew --cert-name "$SITE_DOMAIN"; then
                    nginx_reload || true
                    ok "证书续签检查完成！"
                    return 0
                fi
                warn "直接续签未成功，尝试重新为 ${SITE_DOMAIN} 配置证书..."
            fi
            setup_https_for_domain "$SITE_DOMAIN" "no" "nginx"
            save_site_config
            ;;
    esac
}

cmd_update() {
    require_root update "$@"
    load_global_config

    local target_domain=""
    local update_all="no"
    while [[ $# -gt 0 ]]; do
        case "$1" in
            --all|-a)
                update_all="yes"
                shift
                ;;
            -*)
                err "未知参数: $1"
                return 1
                ;;
            *)
                target_domain="$1"
                shift
                ;;
        esac
    done

    echo
    printf '%b=== 拉取 Heart 最新更新 ===%b\n' "$C_BOLD$C_MAGENTA" "$C_RESET"

    if ! command -v git >/dev/null 2>&1; then
        info "正在安装 git..."
        pkg_install git || return 1
    fi

    local old_cli_hash="" new_cli_hash=""
    if [[ -d "${CFG_REPO_DIR}/.git" ]]; then
        old_cli_hash="$(git -C "$CFG_REPO_DIR" rev-parse --short HEAD 2>/dev/null || true)"
        info "正在更新 Heart 管理脚本 (${CFG_REPO_URL} @ ${CFG_CLI_BRANCH})..."
        git -C "$CFG_REPO_DIR" fetch --depth=1 --no-tags origin "refs/heads/${CFG_CLI_BRANCH}" || return 1
        git -C "$CFG_REPO_DIR" reset --hard FETCH_HEAD >/dev/null || return 1
    else
        ensure_repo || return 1
    fi
    new_cli_hash="$(git -C "$CFG_REPO_DIR" rev-parse --short HEAD 2>/dev/null || echo "unknown")"

    if [[ -f "${CFG_REPO_DIR}/heart.sh" ]]; then
        mkdir -p "$(dirname "$HEART_BIN_PATH")"
        install -m 755 "${CFG_REPO_DIR}/heart.sh" "$HEART_BIN_PATH"
        ok "全局命令 ${HEART_BIN_PATH} 已同步至最新 (${old_cli_hash:-首次} -> ${new_cli_hash})"
    fi

    local domains=() d
    while IFS= read -r d; do
        [[ -n "$d" ]] && domains+=("$d")
    done < <(list_site_domains)

    if [[ ${#domains[@]} -eq 0 ]]; then
        save_global_config
        echo
        info "当前尚未部署任何域名站点，已仅完成管理脚本更新。"
        return 0
    fi

    local target_domains=()
    if [[ -n "$target_domain" ]]; then
        target_domain="$(normalize_domain "$target_domain")"
        if ! site_exists "$target_domain"; then
            err "未找到已部署域名: ${target_domain}"
            return 1
        fi
        target_domains=("$target_domain")
    elif [[ "$update_all" == "yes" ]] || ! has_tty || [[ ${#domains[@]} -eq 1 ]]; then
        target_domains=("${domains[@]}")
    else
        echo
        info "检测到 ${#domains[@]} 个已部署站点："
        local i
        for ((i = 0; i < ${#domains[@]}; i++)); do
            load_site_config "${domains[$i]}"
            printf '  %b%2d.%b %-24s [%s @ %s]\n' \
                "$C_CYAN" "$((i + 1))" "$C_RESET" "$SITE_DOMAIN" "$SITE_BRANCH" "${SITE_COMMIT:-unknown}"
        done
        while true; do
            local uchoice=""
            tty_read "请选择更新范围 [0=全部站点(默认), 1-${#domains[@]}=指定站点, q=跳过站点更新]: " uchoice
            uchoice="$(printf '%s' "$uchoice" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
            if [[ -z "$uchoice" || "$uchoice" == "0" ]]; then
                target_domains=("${domains[@]}")
                break
            elif [[ "$uchoice" == "q" || "$uchoice" == "Q" ]]; then
                target_domains=()
                break
            elif [[ "$uchoice" =~ ^[0-9]+$ ]] && (( uchoice >= 1 && uchoice <= ${#domains[@]} )); then
                target_domains=("${domains[$((uchoice - 1))]}")
                break
            else
                err "无效输入，请输入 0、1-${#domains[@]} 或 q。"
            fi
        done
    fi

    if [[ ${#target_domains[@]} -gt 0 ]]; then
        echo
        for d in "${target_domains[@]}"; do
            load_site_config "$d" || continue
            local prev_commit="$SITE_COMMIT"
            if fetch_and_sync_branch "$SITE_BRANCH" "$SITE_WEB_DIR"; then
                SITE_COMMIT="$LAST_SYNC_COMMIT"
                SITE_COMMIT_DATE="$LAST_SYNC_DATE"
                save_site_config
                if [[ -n "$prev_commit" && "$prev_commit" == "$SITE_COMMIT" ]]; then
                    ok "${d} [${SITE_BRANCH}]: 已是最新 (${SITE_COMMIT})"
                else
                    ok "${d} [${SITE_BRANCH}]: ${prev_commit:-无} -> ${SITE_COMMIT}${LAST_SYNC_SUBJECT:+ (${LAST_SYNC_SUBJECT})}"
                fi
            else
                warn "${d} [${SITE_BRANCH}]: 更新失败"
            fi
        done
    fi

    save_global_config
}

cmd_list() {
    load_global_config

    local domains=() d
    while IFS= read -r d; do
        [[ -n "$d" ]] && domains+=("$d")
    done < <(list_site_domains)

    echo
    printf '%b==============================================================================%b\n' "$C_MAGENTA" "$C_RESET"
    printf '  %bHeart 已部署站点列表 (%d 个)%b\n' "$C_BOLD" "${#domains[@]}" "$C_RESET"
    printf '%b------------------------------------------------------------------------------%b\n' "$C_DIM" "$C_RESET"

    if [[ ${#domains[@]} -eq 0 ]]; then
        printf '  %b尚未部署任何域名站点，可运行 heart deploy <域名> 进行部署。%b\n' "$C_YELLOW" "$C_RESET"
    else
        printf '  %-24s %-20s %-9s %-11s %s\n' "域名" "分支" "提交" "模式" "访问地址/目录"
        printf '%b------------------------------------------------------------------------------%b\n' "$C_DIM" "$C_RESET"
        for d in "${domains[@]}"; do
            load_site_config "$d"
            printf '  %-24s %-20s %-9s %-11s %s\n' \
                "$SITE_DOMAIN" \
                "$SITE_BRANCH" \
                "${SITE_COMMIT:-unknown}" \
                "${SITE_DEPLOY_MODE:-nginx}" \
                "$(get_site_access_url)"
        done
    fi
    printf '%b==============================================================================%b\n' "$C_MAGENTA" "$C_RESET"
}

print_site_detail_card() {
    local domain="$1"
    load_site_config "$domain" || return 1

    local svc_state site_files_ok="完整" f cert_info="未配置" conf_path="未生成"
    svc_state="$(get_site_service_label)"

    for f in "${HEART_SITE_FILES[@]}"; do
        if [[ ! -f "${SITE_WEB_DIR}/${f}" ]]; then
            site_files_ok="${C_YELLOW}不完整 (缺少 ${f})${C_RESET}"
            break
        fi
    done

    case "${SITE_DEPLOY_MODE:-}" in
        caddy)
            conf_path="${SITE_CADDYFILE:-$HEART_CADDYFILE}"
            if [[ "$SITE_HTTPS" == "yes" ]]; then
                cert_info="${C_GREEN}由 Caddy 自动托管${C_RESET}"
            fi
            ;;
        apache)
            conf_path="${SITE_APACHE_CONF:-未生成}"
            ;;
        standalone)
            conf_path="${SITE_STANDALONE_CONF:-未生成}"
            cert_info="由前端反代负责 (独立端口 ${SITE_BIND_ADDR}:${SITE_PORT})"
            ;;
        static)
            conf_path="由现有 Web 服务托管"
            cert_info="由现有 Web 服务负责"
            ;;
        *)
            conf_path="${SITE_NGINX_CONF:-未生成}"
            ;;
    esac

    if [[ "$cert_info" == "未配置" && -n "$SITE_DOMAIN" && -f "/etc/letsencrypt/live/${SITE_DOMAIN}/fullchain.pem" ]] && command -v openssl >/dev/null 2>&1; then
        local enddate
        enddate="$(openssl x509 -enddate -noout -in "/etc/letsencrypt/live/${SITE_DOMAIN}/fullchain.pem" 2>/dev/null | cut -d= -f2- || true)"
        if [[ -n "$enddate" ]]; then
            cert_info="${C_GREEN}有效${C_RESET} (到期: ${enddate})"
        else
            cert_info="${C_GREEN}已配置${C_RESET}"
        fi
    elif [[ "$cert_info" == "未配置" && "$SITE_HTTPS" == "yes" ]]; then
        cert_info="${C_GREEN}已启用${C_RESET}"
    fi

    echo
    printf '%b--------------------------------------------------%b\n' "$C_MAGENTA" "$C_RESET"
    printf '  %b站点域名 : %s%b\n' "$C_BOLD" "$SITE_DOMAIN" "$C_RESET"
    printf '  部署分支 : %b%s%b (%s%s)\n' "$C_CYAN" "$SITE_BRANCH" "$C_RESET" "${SITE_COMMIT:-unknown}" "${SITE_COMMIT_DATE:+, ${SITE_COMMIT_DATE}}"
    printf '  部署模式 : %s\n' "${SITE_DEPLOY_MODE:-nginx}"
    printf '  访问地址 : %b%s%b\n' "$C_CYAN" "$(get_site_access_url)" "$C_RESET"
    printf '  SSL 证书 : %b\n' "$cert_info"
    printf '  Web 服务 : %b\n' "$svc_state"
    printf '  配置文件 : %s\n' "$conf_path"
    printf '  站点目录 : %s (%b)\n' "$SITE_WEB_DIR" "$site_files_ok"
}

cmd_status() {
    load_global_config

    local target_domain="${1:-}"
    if [[ -n "$target_domain" ]]; then
        target_domain="$(normalize_domain "$target_domain")"
        if ! site_exists "$target_domain"; then
            err "未找到已部署域名: ${target_domain}"
            return 1
        fi
        print_site_detail_card "$target_domain"
        printf '%b--------------------------------------------------%b\n' "$C_MAGENTA" "$C_RESET"
        return 0
    fi

    local cli_ver site_count
    cli_ver="$(get_local_cli_version)"
    site_count="$(count_sites)"

    echo
    printf '%b==================================================%b\n' "$C_MAGENTA" "$C_RESET"
    printf '  %bHeart 运行总览%b\n' "$C_BOLD" "$C_RESET"
    printf '%b--------------------------------------------------%b\n' "$C_DIM" "$C_RESET"
    printf '  CLI 版本 : %s (分支: %s)\n' "$cli_ver" "$CFG_CLI_BRANCH"
    printf '  已部署数 : %s 个站点\n' "$site_count"
    printf '  源码仓库 : %s\n' "$CFG_REPO_DIR"
    printf '  命令路径 : %s\n' "$HEART_BIN_PATH"
    printf '%b==================================================%b\n' "$C_MAGENTA" "$C_RESET"

    local d
    while IFS= read -r d; do
        [[ -n "$d" ]] || continue
        print_site_detail_card "$d"
    done < <(list_site_domains)

    if [[ "$site_count" -eq 0 ]]; then
        echo
        info "当前尚未部署任何域名站点，可运行 heart deploy <域名> -b <分支> 进行部署。"
    else
        printf '%b--------------------------------------------------%b\n' "$C_MAGENTA" "$C_RESET"
    fi
}

cmd_remove() {
    require_root remove "$@"
    load_global_config

    local input_domain=""
    local force_yes="no"
    while [[ $# -gt 0 ]]; do
        case "$1" in
            -y|--yes) force_yes="yes"; shift ;;
            -*) err "未知参数: $1"; return 1 ;;
            *) input_domain="$1"; shift ;;
        esac
    done

    echo
    printf '%b=== 移除单个域名站点 ===%b\n' "$C_BOLD$C_RED" "$C_RESET"

    if [[ -z "$input_domain" ]]; then
        if ! has_tty; then
            err "非交互环境下请传入要移除的域名，例如: heart remove love.example.com -y"
            return 1
        fi
        local rc=0
        prompt_select_site "请选择要移除的域名站点" input_domain || rc=$?
        if [[ $rc -ne 0 ]]; then
            [[ $rc -eq 2 ]] && info "已取消操作。"
            return 0
        fi
    else
        input_domain="$(normalize_domain "$input_domain")"
        if ! site_exists "$input_domain"; then
            err "未找到已部署域名: ${input_domain}"
            return 1
        fi
    fi

    load_site_config "$input_domain" || return 1

    echo "即将仅移除域名 ${SITE_DOMAIN}（不会影响其他已部署域名和 heart 命令）："
    echo "  - 部署分支: ${SITE_BRANCH} (${SITE_COMMIT:-unknown})"
    echo "  - 站点配置/服务 (${SITE_DEPLOY_MODE:-nginx})"
    echo "  - 站点目录 (${SITE_WEB_DIR})"
    if [[ "$SITE_CERT_MANAGED" == "yes" ]]; then
        echo "  - SSL 证书 (${SITE_DOMAIN})"
    fi
    echo

    if [[ "$force_yes" != "yes" ]]; then
        if ! has_tty; then
            err "非交互环境下移除站点请添加 -y / --yes 参数"
            return 1
        fi
        local confirm=""
        tty_read "确认移除站点 ${SITE_DOMAIN} 吗？[y/N]: " confirm
        if [[ ! "$confirm" =~ ^[Yy]$ ]]; then
            info "已取消移除。"
            return 0
        fi
    fi

    remove_site_nginx_config
    remove_site_caddy_config
    remove_site_apache_config
    remove_site_standalone_service

    if [[ "$SITE_CERT_MANAGED" == "yes" ]] && command -v certbot >/dev/null 2>&1; then
        local del_cert="yes"
        if [[ "$force_yes" != "yes" ]] && has_tty; then
            local ans=""
            tty_read "是否同时删除域名 ${SITE_DOMAIN} 的 SSL 证书？[Y/n]: " ans
            [[ "$ans" =~ ^[Nn]$ ]] && del_cert="no"
        fi
        if [[ "$del_cert" == "yes" ]]; then
            info "正在删除 SSL 证书 (${SITE_DOMAIN})..."
            certbot delete --cert-name "$SITE_DOMAIN" --non-interactive >/dev/null 2>&1 || true
        fi
    fi

    if [[ -d "$SITE_WEB_DIR" ]]; then
        info "正在删除站点目录 ${SITE_WEB_DIR}..."
        safe_rm_site_web_dir "$SITE_WEB_DIR" "$SITE_DOMAIN"
    fi

    local cfg_file
    cfg_file="$(site_config_path "$SITE_DOMAIN")"
    if [[ -f "$cfg_file" ]]; then
        rm -f -- "$cfg_file"
    fi
    if [[ "$MIGRATED_IN_MEMORY_DOMAIN" == "$SITE_DOMAIN" ]]; then
        MIGRATED_IN_MEMORY_DOMAIN=""
    fi

    ok "站点 ${SITE_DOMAIN} 已移除（剩余站点: $(count_sites) 个）。"
}

cmd_uninstall() {
    require_root uninstall "$@"
    load_global_config

    local force_yes="no"
    local purge_deps="ask"
    while [[ $# -gt 0 ]]; do
        case "$1" in
            -y|--yes) force_yes="yes"; shift ;;
            --purge-deps) purge_deps="yes"; shift ;;
            --keep-deps)  purge_deps="no"; shift ;;
            *) err "未知参数: $1"; return 1 ;;
        esac
    done

    local domains=() d
    while IFS= read -r d; do
        [[ -n "$d" ]] && domains+=("$d")
    done < <(list_site_domains)

    echo
    printf '%b=== 完全卸载 Heart ===%b\n' "$C_BOLD$C_RED" "$C_RESET"
    echo "即将清理以下 Heart 专属内容（不会影响你服务器上的非 Heart 网站）："
    echo "  - 所有已部署的 Heart 站点配置、独立端口服务与 SSL 证书 (${#domains[@]} 个站点)"
    if [[ ${#domains[@]} -gt 0 ]]; then
        for d in "${domains[@]}"; do
            load_site_config "$d"
            echo "      * ${SITE_DOMAIN} [${SITE_BRANCH}] (${SITE_DEPLOY_MODE:-nginx})"
        done
    fi
    echo "  - 站点文件根目录 (${HEART_SITES_WEB_ROOT} 及 ${CFG_WEB_DIR})"
    echo "  - 源码仓库目录 (${CFG_REPO_DIR})"
    echo "  - 配置数据目录 (${HEART_CONFIG_DIR})"
    echo "  - 全局管理命令 (${HEART_BIN_PATH})"
    echo

    if [[ "$force_yes" != "yes" ]]; then
        if ! has_tty; then
            err "非交互环境下卸载请添加 -y / --yes 参数"
            return 1
        fi
        local confirm=""
        tty_read "确认要完全卸载 Heart 吗？此操作不可撤销 [y/N]: " confirm
        if [[ ! "$confirm" =~ ^[Yy]$ ]]; then
            info "已取消卸载。"
            return 0
        fi
    fi

    local delete_managed_certs="yes"
    if [[ "$force_yes" != "yes" ]] && has_tty && [[ ${#domains[@]} -gt 0 ]]; then
        local has_managed_cert="no"
        for d in "${domains[@]}"; do
            load_site_config "$d"
            if [[ "$SITE_CERT_MANAGED" == "yes" ]]; then
                has_managed_cert="yes"
                break
            fi
        done
        if [[ "$has_managed_cert" == "yes" ]]; then
            local ans=""
            tty_read "是否同时删除 Heart 管理的域名 SSL 证书？[Y/n]: " ans
            [[ "$ans" =~ ^[Nn]$ ]] && delete_managed_certs="no"
        fi
    fi

    # 1. 逐一清理所有已注册站点
    if [[ ${#domains[@]} -gt 0 ]]; then
        info "正在清理所有 Heart 站点配置与服务..."
        for d in "${domains[@]}"; do
            load_site_config "$d" || continue
            remove_site_nginx_config
            remove_site_caddy_config
            remove_site_apache_config
            remove_site_standalone_service
            if [[ "$delete_managed_certs" == "yes" && "$SITE_CERT_MANAGED" == "yes" ]] && command -v certbot >/dev/null 2>&1; then
                info "正在删除 SSL 证书 (${SITE_DOMAIN})..."
                certbot delete --cert-name "$SITE_DOMAIN" --non-interactive >/dev/null 2>&1 || true
            fi
            if [[ -d "$SITE_WEB_DIR" ]]; then
                safe_rm_dir "$SITE_WEB_DIR" || true
            fi
        done
    fi

    # 2. 兜底清理可能残留的旧版单站点配置
    reset_site_vars
    local legacy_paths=(
        "${HEART_NGINX_ETC_DIR}/sites-enabled/heart.conf"
        "${HEART_NGINX_ETC_DIR}/sites-available/heart.conf"
        "${HEART_NGINX_ETC_DIR}/conf.d/heart.conf"
        "${HEART_NGINX_ETC_DIR}/http.d/heart.conf"
        "${HEART_APACHE_ETC_DIR}/sites-enabled/heart.conf"
        "${HEART_APACHE_ETC_DIR}/sites-available/heart.conf"
        "${HEART_APACHE_ETC_DIR}/sites-enabled/heart-le-ssl.conf"
        "${HEART_APACHE_ETC_DIR}/sites-available/heart-le-ssl.conf"
    )
    local p
    for p in "${legacy_paths[@]}"; do
        if [[ -e "$p" || -L "$p" ]]; then
            rm -f -- "$p"
        fi
    done
    if [[ -f "$HEART_CADDYFILE" ]]; then
        remove_caddy_block_from_file "__LEGACY_ALL__" "$HEART_CADDYFILE"
        if caddy_is_active; then
            has_systemd && systemctl reload caddy >/dev/null 2>&1 || caddy reload --config "$HEART_CADDYFILE" >/dev/null 2>&1 || true
        fi
    fi
    SITE_STANDALONE_UNIT="$HEART_LEGACY_STANDALONE_SERVICE"
    SITE_STANDALONE_CONF="${HEART_CONFIG_DIR}/nginx-standalone.conf"
    SITE_STANDALONE_PID="${HEART_CONFIG_DIR}/heart-nginx.pid"
    remove_site_standalone_service

    # 3. 询问是否卸载由本脚本安装的 Nginx / Certbot
    if [[ "$CFG_INSTALLED_NGINX" == "yes" || "$CFG_INSTALLED_CERTBOT" == "yes" ]]; then
        local do_purge="no"
        if [[ "$purge_deps" == "yes" ]]; then
            do_purge="yes"
        elif [[ "$purge_deps" == "ask" && "$force_yes" != "yes" ]] && has_tty; then
            if has_other_nginx_sites; then
                warn "检测到 Nginx 中还存在其他站点配置，建议保留 Nginx！"
            fi
            local ans=""
            tty_read "检测到 Nginx/Certbot 由本脚本安装，是否一并卸载？[y/N]: " ans
            [[ "$ans" =~ ^[Yy]$ ]] && do_purge="yes"
        fi

        if [[ "$do_purge" == "yes" ]]; then
            if [[ "$CFG_INSTALLED_CERTBOT" == "yes" ]]; then
                info "正在卸载 Certbot..."
                local pm
                pm="$(detect_pkg_manager)"
                case "$pm" in
                    apt|dnf|yum) pkg_remove certbot python3-certbot-nginx python3-certbot-apache ;;
                    apk|pacman)  pkg_remove certbot certbot-nginx certbot-apache ;;
                esac
            fi
            if [[ "$CFG_INSTALLED_NGINX" == "yes" ]]; then
                info "正在停止并卸载系统 Nginx..."
                nginx_stop_and_disable
                pkg_remove nginx
            fi
        fi
    fi

    # 4. 清理目录与全局命令
    if [[ -d "$HEART_SITES_WEB_ROOT" ]]; then
        info "正在删除多站点目录 ${HEART_SITES_WEB_ROOT}..."
        safe_rm_dir "$HEART_SITES_WEB_ROOT"
    fi
    if [[ -d "$CFG_WEB_DIR" ]]; then
        info "正在删除默认站点目录 ${CFG_WEB_DIR}..."
        safe_rm_dir "$CFG_WEB_DIR"
    fi
    if [[ -d "$CFG_REPO_DIR" ]]; then
        info "正在删除源码目录 ${CFG_REPO_DIR}..."
        safe_rm_dir "$CFG_REPO_DIR"
    fi
    if [[ -d "$HEART_CONFIG_DIR" ]]; then
        info "正在删除配置目录 ${HEART_CONFIG_DIR}..."
        safe_rm_dir "$HEART_CONFIG_DIR"
    fi
    if [[ -f "$HEART_BIN_PATH" || -L "$HEART_BIN_PATH" ]]; then
        info "正在删除全局命令 ${HEART_BIN_PATH}..."
        rm -f -- "$HEART_BIN_PATH"
    fi

    echo
    ok "Heart 已完全卸载清理完成！"
    exit 0
}

cmd_help() {
    cat <<EOF
Heart 多域名多分支一键部署管理工具 (https://github.com/VAR7IANT/Heart)

用法:
  heart                              打开交互式管理面板
  heart deploy [域名] [选项]         部署新域名或重新配置域名（自选 Git 分支 + 多服务共存）
      -b, --branch <分支>            指定要部署的 Git 分支（默认交互式选择或 main）
      --https                        自动申请 HTTPS 证书 (默认)
      --no-https                     仅配置 HTTP，跳过证书申请
      --mode <模式>                  指定模式: nginx / caddy / apache / standalone / static
      --port <端口>                  独立端口模式监听端口 (例如 8080，不占用 80/443)
      --bind <地址>                  独立端口模式监听地址 (默认 0.0.0.0，可设为 127.0.0.1)
      -y, --yes                      非交互确认模式
  heart switch [域名] [分支]         为已部署的域名切换 Git 分支（不影响其他域名和 SSL）
  heart branches                     列出远程仓库可用分支及各域名部署情况
  heart list                         列出所有已部署的域名站点与对应分支
  heart status [域名]                查看全部或指定域名的运行状态与配置
  heart update [域名 | --all]        拉取最新代码（各域名自动拉取各自绑定的分支）并更新 CLI
  heart ssl [域名]                   为指定域名申请或续签 HTTPS 证书
  heart remove [域名] [-y]           移除单个域名站点（保留其他域名和 heart 命令）
  heart uninstall [选项]             完全卸载 Heart 及全部站点配置（不影响非 Heart 网站）
      -y, --yes                      跳过确认直接卸载
      --purge-deps                   同时卸载由本脚本安装的 Nginx / Certbot
      --keep-deps                    保留 Nginx / Certbot
  heart help                         显示此帮助信息
EOF
}

# ==============================================================================
# 交互式主菜单
# ==============================================================================

show_menu() {
    require_root
    if ! has_tty; then
        cmd_help
        return 0
    fi

    while true; do
        load_global_config
        local ver domains=() d
        ver="$(get_local_cli_version)"
        while IFS= read -r d; do
            [[ -n "$d" ]] && domains+=("$d")
        done < <(list_site_domains)

        echo
        printf '%b==================================================%b\n' "$C_MAGENTA" "$C_RESET"
        printf '      %b♥  Heart 多域名多分支管理面板  ♥%b\n' "$C_BOLD$C_RED" "$C_RESET"
        printf '%b==================================================%b\n' "$C_MAGENTA" "$C_RESET"
        printf '  CLI 版本   : %s\n' "$ver"
        printf '  已部署站点 : %d 个\n' "${#domains[@]}"
        if [[ ${#domains[@]} -eq 0 ]]; then
            printf '  %b(尚未部署任何域名站点)%b\n' "$C_YELLOW" "$C_RESET"
        else
            local idx=1
            for d in "${domains[@]}"; do
                load_site_config "$d"
                printf '  %b%2d.%b %-20s %b[%s @ %s]%b  %b%s%b (%s)\n' \
                    "$C_CYAN" "$idx" "$C_RESET" \
                    "$SITE_DOMAIN" \
                    "$C_GREEN" "$SITE_BRANCH" "${SITE_COMMIT:-unknown}" "$C_RESET" \
                    "$C_CYAN" "$(get_site_access_url)" "$C_RESET" \
                    "${SITE_DEPLOY_MODE:-nginx}"
                idx=$((idx + 1))
            done
        fi
        printf '%b--------------------------------------------------%b\n' "$C_DIM" "$C_RESET"
        printf '  %b1.%b 新增 / 部署域名 (自选分支 + 自动适配 Web 服务)\n' "$C_GREEN" "$C_RESET"
        printf '  %b2.%b 切换域名分支 (给已部署域名更换分支)\n' "$C_CYAN" "$C_RESET"
        printf '  %b3.%b 拉取更新 (更新站点分支代码与脚本)\n' "$C_CYAN" "$C_RESET"
        printf '  %b4.%b 查看站点状态与详细配置\n' "$C_BLUE" "$C_RESET"
        printf '  %b5.%b 申请 / 续签 SSL 证书\n' "$C_YELLOW" "$C_RESET"
        printf '  %b6.%b 移除单个域名站点\n' "$C_YELLOW" "$C_RESET"
        printf '  %b7.%b 完全卸载 Heart (移除全部站点与工具)\n' "$C_RED" "$C_RESET"
        printf '  %b0.%b 退出\n' "$C_DIM" "$C_RESET"
        printf '%b==================================================%b\n' "$C_MAGENTA" "$C_RESET"

        local choice=""
        tty_read "请输入选项 [0-7]: " choice
        case "$choice" in
            1)
                cmd_deploy || true
                pause_prompt
                ;;
            2)
                cmd_switch || true
                pause_prompt
                ;;
            3)
                if cmd_update; then
                    if [[ -x "$HEART_BIN_PATH" && -z "${HEART_NO_REEXEC:-}" ]]; then
                        pause_prompt
                        exec "$HEART_BIN_PATH"
                    fi
                fi
                pause_prompt
                ;;
            4)
                cmd_status || true
                pause_prompt
                ;;
            5)
                cmd_ssl || true
                pause_prompt
                ;;
            6)
                cmd_remove || true
                pause_prompt
                ;;
            7)
                cmd_uninstall || true
                pause_prompt
                ;;
            0|q|Q)
                echo "已退出 Heart 管理面板。"
                exit 0
                ;;
            *)
                warn "无效选项，请输入 0-7 之间的数字。"
                ;;
        esac
    done
}

main() {
    local subcmd="${1:-}"
    case "$subcmd" in
        "")
            show_menu
            ;;
        deploy|domain|add)
            shift
            cmd_deploy "$@"
            ;;
        switch|branch|checkout)
            shift
            cmd_switch "$@"
            ;;
        branches|list-branches)
            shift
            cmd_branches "$@"
            ;;
        list|ls|sites)
            shift
            cmd_list "$@"
            ;;
        update|upgrade|pull)
            shift
            cmd_update "$@"
            ;;
        status|info)
            shift
            cmd_status "$@"
            ;;
        ssl|cert|https)
            shift
            cmd_ssl "$@"
            ;;
        remove|rm|del|delete)
            shift
            cmd_remove "$@"
            ;;
        uninstall|purge)
            shift
            cmd_uninstall "$@"
            ;;
        help|-h|--help)
            cmd_help
            ;;
        *)
            err "未知子命令: ${subcmd}"
            echo
            cmd_help
            exit 1
            ;;
    esac
}

main "$@"
