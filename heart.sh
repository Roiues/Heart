#!/usr/bin/env bash
set -euo pipefail

# Heart CLI - 一键部署域名、多 Web 服务共存、拉取更新、状态查看与完全卸载管理脚本
# Repository: https://github.com/VAR7IANT/Heart

readonly HEART_DEFAULT_REPO_URL="${HEART_REPO_URL:-https://github.com/VAR7IANT/Heart.git}"
readonly HEART_DEFAULT_BRANCH="${HEART_BRANCH:-main}"
readonly HEART_CONFIG_DIR="${HEART_CONFIG_DIR:-/etc/heart}"
readonly HEART_CONFIG_FILE="${HEART_CONFIG_DIR}/config.env"
readonly HEART_BIN_PATH="${HEART_BIN_PATH:-/usr/local/bin/heart}"
readonly HEART_DEFAULT_REPO_DIR="${HEART_REPO_DIR:-/opt/heart}"
readonly HEART_DEFAULT_WEB_DIR="${HEART_WEB_DIR:-/var/www/heart}"
readonly HEART_NGINX_ETC_DIR="${HEART_NGINX_ETC_DIR:-/etc/nginx}"
readonly HEART_CADDYFILE="${HEART_CADDYFILE:-/etc/caddy/Caddyfile}"
readonly HEART_APACHE_ETC_DIR="${HEART_APACHE_ETC_DIR:-/etc/apache2}"
readonly HEART_SYSTEMD_DIR="${HEART_SYSTEMD_DIR:-/etc/systemd/system}"
readonly HEART_LOG_DIR="${HEART_LOG_DIR:-/var/log}"
readonly HEART_STANDALONE_SERVICE="heart-web"
readonly HEART_SITE_FILES=("index.html" "style.css" "app.js" "heartbeat.js")

# 运行时配置变量（由 load_config 加载）
CFG_REPO_URL="$HEART_DEFAULT_REPO_URL"
CFG_BRANCH="$HEART_DEFAULT_BRANCH"
CFG_REPO_DIR="$HEART_DEFAULT_REPO_DIR"
CFG_WEB_DIR="$HEART_DEFAULT_WEB_DIR"
CFG_DOMAIN=""
CFG_HTTPS="no"
CFG_DEPLOY_MODE=""
CFG_PORT="80"
CFG_BIND_ADDR="0.0.0.0"
CFG_NGINX_CONF=""
CFG_NGINX_LINK=""
CFG_APACHE_CONF=""
CFG_CADDYFILE=""
CFG_STANDALONE_CONF=""
CFG_INSTALLED_NGINX="no"
CFG_INSTALLED_CERTBOT="no"
CFG_CERT_MANAGED="no"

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

# 重置内存中的配置变量到默认值
reset_config_vars() {
    CFG_REPO_URL="$HEART_DEFAULT_REPO_URL"
    CFG_BRANCH="$HEART_DEFAULT_BRANCH"
    CFG_REPO_DIR="$HEART_DEFAULT_REPO_DIR"
    CFG_WEB_DIR="$HEART_DEFAULT_WEB_DIR"
    CFG_DOMAIN=""
    CFG_HTTPS="no"
    CFG_DEPLOY_MODE=""
    CFG_PORT="80"
    CFG_BIND_ADDR="0.0.0.0"
    CFG_NGINX_CONF=""
    CFG_NGINX_LINK=""
    CFG_APACHE_CONF=""
    CFG_CADDYFILE=""
    CFG_STANDALONE_CONF=""
    CFG_INSTALLED_NGINX="no"
    CFG_INSTALLED_CERTBOT="no"
    CFG_CERT_MANAGED="no"
}

# 加载持久化配置
load_config() {
    reset_config_vars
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
                CFG_BRANCH)            CFG_BRANCH="$val" ;;
                CFG_REPO_DIR)          CFG_REPO_DIR="$val" ;;
                CFG_WEB_DIR)           CFG_WEB_DIR="$val" ;;
                CFG_DOMAIN)            CFG_DOMAIN="$val" ;;
                CFG_HTTPS)             CFG_HTTPS="$val" ;;
                CFG_DEPLOY_MODE)       CFG_DEPLOY_MODE="$val" ;;
                CFG_PORT)              CFG_PORT="$val" ;;
                CFG_BIND_ADDR)         CFG_BIND_ADDR="$val" ;;
                CFG_NGINX_CONF)        CFG_NGINX_CONF="$val" ;;
                CFG_NGINX_LINK)        CFG_NGINX_LINK="$val" ;;
                CFG_APACHE_CONF)       CFG_APACHE_CONF="$val" ;;
                CFG_CADDYFILE)         CFG_CADDYFILE="$val" ;;
                CFG_STANDALONE_CONF)   CFG_STANDALONE_CONF="$val" ;;
                CFG_INSTALLED_NGINX)   CFG_INSTALLED_NGINX="$val" ;;
                CFG_INSTALLED_CERTBOT) CFG_INSTALLED_CERTBOT="$val" ;;
                CFG_CERT_MANAGED)      CFG_CERT_MANAGED="$val" ;;
            esac
        done < "$HEART_CONFIG_FILE"
    fi
    # 兼容旧版配置：已绑定域名但未记录部署模式时默认为 nginx
    if [[ -n "$CFG_DOMAIN" && -z "$CFG_DEPLOY_MODE" ]]; then
        CFG_DEPLOY_MODE="nginx"
    fi
    if [[ -z "$CFG_PORT" ]]; then
        CFG_PORT="80"
    fi
    if [[ -z "$CFG_BIND_ADDR" ]]; then
        CFG_BIND_ADDR="0.0.0.0"
    fi
}

# 保存持久化配置
save_config() {
    mkdir -p "$HEART_CONFIG_DIR"
    chmod 755 "$HEART_CONFIG_DIR"
    cat > "$HEART_CONFIG_FILE" <<EOF
# Heart 自动生成的配置文件
CFG_REPO_URL="${CFG_REPO_URL}"
CFG_BRANCH="${CFG_BRANCH}"
CFG_REPO_DIR="${CFG_REPO_DIR}"
CFG_WEB_DIR="${CFG_WEB_DIR}"
CFG_DOMAIN="${CFG_DOMAIN}"
CFG_HTTPS="${CFG_HTTPS}"
CFG_DEPLOY_MODE="${CFG_DEPLOY_MODE}"
CFG_PORT="${CFG_PORT}"
CFG_BIND_ADDR="${CFG_BIND_ADDR}"
CFG_NGINX_CONF="${CFG_NGINX_CONF}"
CFG_NGINX_LINK="${CFG_NGINX_LINK}"
CFG_APACHE_CONF="${CFG_APACHE_CONF}"
CFG_CADDYFILE="${CFG_CADDYFILE}"
CFG_STANDALONE_CONF="${CFG_STANDALONE_CONF}"
CFG_INSTALLED_NGINX="${CFG_INSTALLED_NGINX}"
CFG_INSTALLED_CERTBOT="${CFG_INSTALLED_CERTBOT}"
CFG_CERT_MANAGED="${CFG_CERT_MANAGED}"
EOF
    chmod 644 "$HEART_CONFIG_FILE"
}

# 检测系统包管理器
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

# 规范化并校验域名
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

# 同步静态页面文件到网站根目录
sync_site_files() {
    if [[ ! -d "$CFG_REPO_DIR" ]]; then
        err "源码目录不存在: $CFG_REPO_DIR"
        return 1
    fi
    mkdir -p "$CFG_WEB_DIR"
    chmod 755 "$CFG_WEB_DIR"

    local f
    for f in "${HEART_SITE_FILES[@]}"; do
        if [[ ! -f "${CFG_REPO_DIR}/${f}" ]]; then
            err "缺少必要文件: ${CFG_REPO_DIR}/${f}"
            return 1
        fi
        install -m 644 "${CFG_REPO_DIR}/${f}" "${CFG_WEB_DIR}/${f}"
    done
    ok "站点静态文件已同步至 ${CFG_WEB_DIR}"
}

# 确保源码仓库存在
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
    git clone --depth=1 --branch "$CFG_BRANCH" "$CFG_REPO_URL" "$CFG_REPO_DIR"
}

# 获取当前本地版本信息
get_local_version() {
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

standalone_is_active() {
    if has_systemd; then
        systemctl is-active --quiet "${HEART_STANDALONE_SERVICE}" 2>/dev/null
        return $?
    fi
    local pidfile="${HEART_CONFIG_DIR}/heart-nginx.pid"
    if [[ -f "$pidfile" ]]; then
        local pid
        pid="$(cat "$pidfile" 2>/dev/null || true)"
        [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null && return 0
    fi
    return 1
}

# 探测指定 TCP 端口的占用进程
detect_port_owner() {
    local port="$1"
    PORT_OWNER_BUSY="no"
    PORT_OWNER_PROC=""
    PORT_OWNER_PID=""
    PORT_OWNER_EXE=""
    PORT_OWNER_SUMMARY=""

    # 支持测试环境注入模拟结果（格式: proc:pid:exe）
    if [[ "$port" == "80" && -n "${HEART_MOCK_PORT80_OWNER:-}" ]]; then
        if [[ "$HEART_MOCK_PORT80_OWNER" == "none" ]]; then
            return 1
        fi
        PORT_OWNER_BUSY="yes"
        IFS=':' read -r PORT_OWNER_PROC PORT_OWNER_PID PORT_OWNER_EXE <<<"$HEART_MOCK_PORT80_OWNER"
        PORT_OWNER_SUMMARY="${PORT_OWNER_PROC:-unknown}${PORT_OWNER_PID:+ (PID ${PORT_OWNER_PID})}${PORT_OWNER_EXE:+ [${PORT_OWNER_EXE}]}"
        return 0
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

# 判断 80 端口是否被“非系统 Nginx”的进程占用（返回 0 表示存在冲突）
is_port_80_conflict() {
    if ! detect_port_owner 80; then
        return 1
    fi
    # 如果系统 nginx 服务正在运行且占用者就是 nginx，则不是冲突，可以直接添加站点并 reload
    if [[ "$PORT_OWNER_PROC" == "nginx" ]] && nginx_is_active; then
        return 1
    fi
    return 0
}

# 获取当前活跃服务描述（用于菜单和状态页）
get_web_service_label() {
    case "${CFG_DEPLOY_MODE:-}" in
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
            if standalone_is_active; then
                echo "${C_GREEN}运行中${C_RESET} (独立端口 ${CFG_BIND_ADDR}:${CFG_PORT})"
            else
                echo "${C_RED}未运行${C_RESET} (独立端口 ${CFG_BIND_ADDR}:${CFG_PORT})"
            fi
            ;;
        static)
            echo "${C_CYAN}静态目录模式${C_RESET} (由现有 Web 服务托管)"
            ;;
        *)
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

detect_nginx_conf_paths() {
    local main_conf="${HEART_NGINX_ETC_DIR}/nginx.conf"
    if [[ -d "${HEART_NGINX_ETC_DIR}/sites-available" && -d "${HEART_NGINX_ETC_DIR}/sites-enabled" ]] && \
       [[ -f "$main_conf" ]] && grep -Eq 'include\s+.*sites-enabled' "$main_conf"; then
        CFG_NGINX_CONF="${HEART_NGINX_ETC_DIR}/sites-available/heart.conf"
        CFG_NGINX_LINK="${HEART_NGINX_ETC_DIR}/sites-enabled/heart.conf"
    elif [[ -d "${HEART_NGINX_ETC_DIR}/conf.d" ]] && \
         { [[ ! -f "$main_conf" ]] || grep -Eq 'include\s+.*conf\.d' "$main_conf"; }; then
        CFG_NGINX_CONF="${HEART_NGINX_ETC_DIR}/conf.d/heart.conf"
        CFG_NGINX_LINK=""
    elif [[ -d "${HEART_NGINX_ETC_DIR}/http.d" ]] && \
         [[ -f "$main_conf" ]] && grep -Eq 'include\s+.*http\.d' "$main_conf"; then
        CFG_NGINX_CONF="${HEART_NGINX_ETC_DIR}/http.d/heart.conf"
        CFG_NGINX_LINK=""
    else
        mkdir -p "${HEART_NGINX_ETC_DIR}/conf.d"
        CFG_NGINX_CONF="${HEART_NGINX_ETC_DIR}/conf.d/heart.conf"
        CFG_NGINX_LINK=""
    fi
}

write_nginx_http_config() {
    local domain="$1"
    local listen_block="    listen 80;"
    if [[ -f /proc/net/if_inet6 ]]; then
        listen_block=$'    listen 80;\n    listen [::]:80;'
    fi

    local conf_dir
    conf_dir="$(dirname "$CFG_NGINX_CONF")"
    mkdir -p "$conf_dir"

    cat > "$CFG_NGINX_CONF" <<EOF
# Managed by Heart CLI (https://github.com/VAR7IANT/Heart)
server {
${listen_block}
    server_name ${domain};

    root ${CFG_WEB_DIR};
    index index.html;

    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types text/plain text/css application/javascript text/javascript image/svg+xml;

    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    location ^~ /.well-known/acme-challenge/ {
        root ${CFG_WEB_DIR};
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

    if [[ -n "$CFG_NGINX_LINK" ]]; then
        ln -sf "$CFG_NGINX_CONF" "$CFG_NGINX_LINK"
    fi
}

# 放行指定防火墙端口
open_firewall_ports() {
    local ports=("$@")
    [[ ${#ports[@]} -eq 0 ]] && ports=(80 443)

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

# 安装 nginx 二进制（参数 $1="start" 时同时启动系统服务，参数 "binary-only" 时不强制启动 80 端口）
ensure_nginx() {
    local mode="${1:-start}"
    if ! command -v nginx >/dev/null 2>&1; then
        info "未检测到 Nginx，正在自动安装..."
        if ! pkg_install nginx; then
            # 在 Ubuntu/Debian 上若 80 端口已被占用，apt 安装完 nginx 二进制后启动服务会报错
            if ! command -v nginx >/dev/null 2>&1; then
                err "Nginx 安装失败。"
                return 1
            fi
            warn "Nginx 二进制已安装，但系统默认服务未启动（可能因为 80 端口已被其他服务占用）。"
        fi
        CFG_INSTALLED_NGINX="yes"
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

# 确保 Certbot 及插件已安装（参数 $1: nginx 或 apache）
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
    ok "Certbot 安装完成"
}

# 检测域名 DNS 是否已指向本机（仅做提示，不强制阻断）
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

# 申请或配置 HTTPS 证书（参数 $1: domain, $2: non_interactive, $3: certbot_plugin）
setup_https_for_domain() {
    local domain="$1"
    local non_interactive="${2:-no}"
    local plugin="${3:-nginx}"

    if ! check_dns_hint "$domain"; then
        if [[ "$non_interactive" != "yes" ]] && has_tty; then
            local cont=""
            tty_read "DNS 可能尚未生效，是否仍继续尝试申请 HTTPS 证书？[y/N]: " cont
            if [[ ! "$cont" =~ ^[Yy]$ ]]; then
                warn "已跳过 HTTPS 申请，稍后解析生效后可运行 heart ssl 补签证书。"
                CFG_HTTPS="no"
                return 0
            fi
        fi
    fi

    if ! ensure_certbot "$plugin"; then
        warn "Certbot 安装失败，保留 HTTP 访问。"
        CFG_HTTPS="no"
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
        CFG_HTTPS="yes"
        CFG_CERT_MANAGED="yes"
        if has_systemd; then
            systemctl enable --now certbot.timer >/dev/null 2>&1 || true
        fi
        ok "HTTPS 证书申请成功并已开启自动跳转 HTTPS！"
        return 0
    else
        warn "SSL 证书申请失败（常见原因：域名未解析到本机、云服务器安全组未放行 80 端口、或触发 Let's Encrypt 频控）。"
        warn "当前站点仍可通过 HTTP 访问: http://${domain}"
        warn "排查完成后，可随时运行 heart ssl 重新申请 HTTPS 证书。"
        CFG_HTTPS="no"
        return 1
    fi
}

# ==============================================================================
# 清理各部署模式的 Heart 专属配置（不影响服务器上其他网站）
# ==============================================================================

remove_nginx_site_configs() {
    local paths=()
    [[ -n "$CFG_NGINX_LINK" ]] && paths+=("$CFG_NGINX_LINK")
    [[ -n "$CFG_NGINX_CONF" ]] && paths+=("$CFG_NGINX_CONF")
    paths+=(
        "${HEART_NGINX_ETC_DIR}/sites-enabled/heart.conf"
        "${HEART_NGINX_ETC_DIR}/sites-available/heart.conf"
        "${HEART_NGINX_ETC_DIR}/conf.d/heart.conf"
        "${HEART_NGINX_ETC_DIR}/http.d/heart.conf"
    )

    local p removed=0
    for p in "${paths[@]}"; do
        if [[ -e "$p" || -L "$p" ]]; then
            rm -f -- "$p"
            removed=1
        fi
    done

    if [[ $removed -eq 1 ]] && command -v nginx >/dev/null 2>&1 && nginx_is_active; then
        if nginx -t >/dev/null 2>&1; then
            nginx_reload || true
        else
            warn "移除 Heart 配置后 nginx -t 检测存在其他配置问题，请手动检查 nginx 配置。"
        fi
    fi
}

remove_caddy_managed_block() {
    local caddyfile="${CFG_CADDYFILE:-$HEART_CADDYFILE}"
    [[ -f "$caddyfile" ]] || return 0
    if ! grep -q '^# BEGIN HEART MANAGED BLOCK$' "$caddyfile"; then
        return 0
    fi

    local tmp
    tmp="$(mktemp)"
    awk '
        /^# BEGIN HEART MANAGED BLOCK$/ { skip=1; next }
        /^# END HEART MANAGED BLOCK$/   { skip=0; next }
        !skip { print }
    ' "$caddyfile" > "$tmp"
    mv -f "$tmp" "$caddyfile"

    if caddy_is_active; then
        if has_systemd; then
            systemctl reload caddy >/dev/null 2>&1 || caddy reload --config "$caddyfile" >/dev/null 2>&1 || true
        elif command -v caddy >/dev/null 2>&1; then
            caddy reload --config "$caddyfile" >/dev/null 2>&1 || true
        fi
    fi
}

remove_apache_site_configs() {
    local conf="${CFG_APACHE_CONF:-${HEART_APACHE_ETC_DIR}/sites-available/heart.conf}"
    local ssl_conf="${HEART_APACHE_ETC_DIR}/sites-available/heart-le-ssl.conf"
    local removed=0

    if command -v a2dissite >/dev/null 2>&1; then
        a2dissite heart.conf >/dev/null 2>&1 || true
        a2dissite heart-le-ssl.conf >/dev/null 2>&1 || true
    fi
    for f in "$conf" "$ssl_conf" "${HEART_APACHE_ETC_DIR}/sites-enabled/heart.conf" "${HEART_APACHE_ETC_DIR}/sites-enabled/heart-le-ssl.conf"; do
        if [[ -e "$f" || -L "$f" ]]; then
            rm -f -- "$f"
            removed=1
        fi
    done

    if [[ $removed -eq 1 ]] && apache_is_active; then
        if has_systemd; then
            systemctl reload apache2 >/dev/null 2>&1 || true
        elif command -v apache2ctl >/dev/null 2>&1; then
            apache2ctl graceful >/dev/null 2>&1 || true
        fi
    fi
}

remove_standalone_service() {
    local unit_file="${HEART_SYSTEMD_DIR}/${HEART_STANDALONE_SERVICE}.service"
    local conf_file="${CFG_STANDALONE_CONF:-${HEART_CONFIG_DIR}/nginx-standalone.conf}"
    local pidfile="${HEART_CONFIG_DIR}/heart-nginx.pid"

    if has_systemd && [[ -f "$unit_file" ]]; then
        systemctl stop "${HEART_STANDALONE_SERVICE}" >/dev/null 2>&1 || true
        systemctl disable "${HEART_STANDALONE_SERVICE}" >/dev/null 2>&1 || true
        rm -f -- "$unit_file"
        systemctl daemon-reload >/dev/null 2>&1 || true
    elif [[ -f "$pidfile" ]]; then
        local pid
        pid="$(cat "$pidfile" 2>/dev/null || true)"
        [[ -n "$pid" ]] && kill "$pid" >/dev/null 2>&1 || true
        rm -f -- "$pidfile"
    fi
    if [[ -f "$conf_file" ]]; then
        rm -f -- "$conf_file"
    fi
}

cleanup_other_deploy_modes() {
    local keep_mode="$1"
    if [[ "$keep_mode" != "nginx" ]]; then remove_nginx_site_configs; fi
    if [[ "$keep_mode" != "caddy" ]]; then remove_caddy_managed_block; fi
    if [[ "$keep_mode" != "apache" ]]; then remove_apache_site_configs; fi
    if [[ "$keep_mode" != "standalone" ]]; then remove_standalone_service; fi
}

has_other_nginx_sites() {
    local count=0 f base
    for f in "${HEART_NGINX_ETC_DIR}"/sites-enabled/* "${HEART_NGINX_ETC_DIR}"/conf.d/*.conf "${HEART_NGINX_ETC_DIR}"/http.d/*.conf; do
        [[ -e "$f" || -L "$f" ]] || continue
        base="$(basename "$f")"
        case "$base" in
            default|default.conf|heart.conf) continue ;;
            *) count=$((count + 1)) ;;
        esac
    done
    [[ $count -gt 0 ]]
}

# ==============================================================================
# 各模式具体部署实现
# ==============================================================================

deploy_via_nginx() {
    local domain="$1"
    local opt_https="$2"
    local non_interactive="$3"

    ensure_nginx start || return 1

    local old_conf="$CFG_NGINX_CONF"
    local old_link="$CFG_NGINX_LINK"
    local old_domain="$CFG_DOMAIN"

    detect_nginx_conf_paths

    local backup_conf=""
    if [[ -f "$CFG_NGINX_CONF" ]]; then
        backup_conf="$(mktemp)"
        cp -a "$CFG_NGINX_CONF" "$backup_conf"
    fi

    if [[ -n "$old_link" && "$old_link" != "$CFG_NGINX_LINK" ]]; then
        rm -f -- "$old_link"
    fi
    if [[ -n "$old_conf" && "$old_conf" != "$CFG_NGINX_CONF" ]]; then
        rm -f -- "$old_conf"
    fi

    info "正在生成 Nginx 站点配置 (${CFG_NGINX_CONF})..."
    write_nginx_http_config "$domain"

    if ! nginx -t; then
        err "Nginx 配置校验失败，正在回滚配置..."
        if [[ -n "$backup_conf" && -f "$backup_conf" ]]; then
            mv -f "$backup_conf" "$CFG_NGINX_CONF"
        else
            rm -f -- "$CFG_NGINX_CONF"
            [[ -n "$CFG_NGINX_LINK" ]] && rm -f -- "$CFG_NGINX_LINK"
        fi
        return 1
    fi
    [[ -n "$backup_conf" ]] && rm -f -- "$backup_conf"

    if ! nginx_reload || ! nginx_is_active; then
        err "Nginx 启动或重载失败，部署未完成！请排查 80 端口占用或 Nginx 日志。"
        return 1
    fi

    cleanup_other_deploy_modes "nginx"
    open_firewall_ports 80 443

    if [[ -n "$old_domain" && "$old_domain" != "$domain" ]]; then
        CFG_HTTPS="no"
        CFG_CERT_MANAGED="no"
    fi

    CFG_DEPLOY_MODE="nginx"
    CFG_DOMAIN="$domain"
    CFG_PORT="80"
    CFG_BIND_ADDR="0.0.0.0"
    save_config
    ok "Nginx HTTP 配置已生效: http://${CFG_DOMAIN}"

    local want_https="no"
    case "$opt_https" in
        yes) want_https="yes" ;;
        no)  want_https="no" ;;
        ask)
            if has_tty; then
                local ans=""
                tty_read "是否自动为 ${CFG_DOMAIN} 申请免费 HTTPS 证书 (Let's Encrypt)？[Y/n]: " ans
                if [[ -z "$ans" || "$ans" =~ ^[Yy]$ ]]; then
                    want_https="yes"
                fi
            else
                want_https="yes"
            fi
            ;;
    esac

    if [[ "$want_https" == "yes" ]]; then
        setup_https_for_domain "$CFG_DOMAIN" "$non_interactive" "nginx" || true
        save_config
    else
        CFG_HTTPS="no"
        save_config
    fi

    echo
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
    ok "Heart 部署完成 (Nginx 模式)！"
    if [[ "$CFG_HTTPS" == "yes" ]]; then
        printf '  访问地址: %bhttps://%s%b\n' "$C_BOLD$C_CYAN" "$CFG_DOMAIN" "$C_RESET"
    else
        printf '  访问地址: %bhttp://%s%b\n' "$C_BOLD$C_CYAN" "$CFG_DOMAIN" "$C_RESET"
    fi
    printf '  站点目录: %s\n' "$CFG_WEB_DIR"
    printf '  配置文件: %s\n' "$CFG_NGINX_CONF"
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
}

deploy_via_caddy() {
    local domain="$1"
    local opt_https="$2"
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

    # 移除已有的 Heart 托管块后重新追加
    local tmp
    tmp="$(mktemp)"
    awk '
        /^# BEGIN HEART MANAGED BLOCK$/ { skip=1; next }
        /^# END HEART MANAGED BLOCK$/   { skip=0; next }
        !skip { print }
    ' "$caddyfile" > "$tmp"

    cat >> "$tmp" <<EOF

# BEGIN HEART MANAGED BLOCK
${site_addr} {
    root * ${CFG_WEB_DIR}
    encode gzip
    header {
        X-Content-Type-Options "nosniff"
        Referrer-Policy "strict-origin-when-cross-origin"
        Cache-Control "no-cache"
    }
    file_server
}
# END HEART MANAGED BLOCK
EOF
    mv -f "$tmp" "$caddyfile"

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

    cleanup_other_deploy_modes "caddy"

    CFG_DEPLOY_MODE="caddy"
    CFG_DOMAIN="$domain"
    CFG_CADDYFILE="$caddyfile"
    CFG_PORT="80"
    CFG_BIND_ADDR="0.0.0.0"
    CFG_CERT_MANAGED="no"
    if [[ "$opt_https" == "no" ]]; then
        CFG_HTTPS="no"
    else
        CFG_HTTPS="yes"
    fi
    save_config

    echo
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
    ok "Heart 已无缝接入现有 Caddy（不影响其他网站）！"
    if [[ "$CFG_HTTPS" == "yes" ]]; then
        printf '  访问地址: %bhttps://%s%b (Caddy 自动签发并续签 HTTPS)\n' "$C_BOLD$C_CYAN" "$CFG_DOMAIN" "$C_RESET"
    else
        printf '  访问地址: %bhttp://%s%b\n' "$C_BOLD$C_CYAN" "$CFG_DOMAIN" "$C_RESET"
    fi
    printf '  站点目录: %s\n' "$CFG_WEB_DIR"
    printf '  配置文件: %s\n' "$CFG_CADDYFILE"
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
}

deploy_via_apache() {
    local domain="$1"
    local opt_https="$2"
    local non_interactive="$3"

    local avail_dir="${HEART_APACHE_ETC_DIR}/sites-available"
    local conf_file="${avail_dir}/heart.conf"
    if [[ ! -d "$avail_dir" ]]; then
        err "未找到 Apache2 站点目录: ${avail_dir}"
        return 1
    fi

    local backup=""
    if [[ -f "$conf_file" ]]; then
        backup="$(mktemp)"
        cp -a "$conf_file" "$backup"
    fi

    info "正在生成 Apache2 虚拟主机配置 (${conf_file})..."
    cat > "$conf_file" <<EOF
# Managed by Heart CLI (https://github.com/VAR7IANT/Heart)
<VirtualHost *:80>
    ServerName ${domain}
    DocumentRoot ${CFG_WEB_DIR}

    <Directory ${CFG_WEB_DIR}>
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
        a2ensite heart.conf >/dev/null
    else
        ln -sf "$conf_file" "${HEART_APACHE_ETC_DIR}/sites-enabled/heart.conf"
    fi

    if command -v apache2ctl >/dev/null 2>&1 && ! apache2ctl configtest >/dev/null 2>&1; then
        err "Apache2 配置校验失败，正在回滚..."
        if [[ -n "$backup" && -f "$backup" ]]; then
            mv -f "$backup" "$conf_file"
        else
            command -v a2dissite >/dev/null 2>&1 && a2dissite heart.conf >/dev/null 2>&1 || true
            rm -f -- "$conf_file" "${HEART_APACHE_ETC_DIR}/sites-enabled/heart.conf"
        fi
        return 1
    fi
    [[ -n "$backup" ]] && rm -f "$backup"

    if has_systemd; then
        systemctl reload apache2 || return 1
    elif command -v apache2ctl >/dev/null 2>&1; then
        apache2ctl graceful || return 1
    fi

    cleanup_other_deploy_modes "apache"

    CFG_DEPLOY_MODE="apache"
    CFG_DOMAIN="$domain"
    CFG_APACHE_CONF="$conf_file"
    CFG_PORT="80"
    CFG_BIND_ADDR="0.0.0.0"
    save_config
    ok "Apache2 HTTP 配置已生效: http://${CFG_DOMAIN}"

    local want_https="no"
    case "$opt_https" in
        yes) want_https="yes" ;;
        no)  want_https="no" ;;
        ask)
            if has_tty; then
                local ans=""
                tty_read "是否自动为 ${CFG_DOMAIN} 申请免费 HTTPS 证书 (Let's Encrypt)？[Y/n]: " ans
                if [[ -z "$ans" || "$ans" =~ ^[Yy]$ ]]; then
                    want_https="yes"
                fi
            else
                want_https="yes"
            fi
            ;;
    esac

    if [[ "$want_https" == "yes" ]]; then
        setup_https_for_domain "$CFG_DOMAIN" "$non_interactive" "apache" || true
        save_config
    else
        CFG_HTTPS="no"
        save_config
    fi

    echo
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
    ok "Heart 已无缝接入现有 Apache2（不影响其他网站）！"
    if [[ "$CFG_HTTPS" == "yes" ]]; then
        printf '  访问地址: %bhttps://%s%b\n' "$C_BOLD$C_CYAN" "$CFG_DOMAIN" "$C_RESET"
    else
        printf '  访问地址: %bhttp://%s%b\n' "$C_BOLD$C_CYAN" "$CFG_DOMAIN" "$C_RESET"
    fi
    printf '  站点目录: %s\n' "$CFG_WEB_DIR"
    printf '  配置文件: %s\n' "$CFG_APACHE_CONF"
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
}

deploy_via_standalone() {
    local domain="$1"
    local port="$2"
    local bind_addr="$3"

    if ! validate_port "$port"; then
        err "无效端口号: ${port}"
        return 1
    fi
    if [[ "$port" == "80" || "$port" == "443" ]]; then
        err "独立端口模式请使用非 80/443 的自定义端口（例如 8080）。"
        return 1
    fi

    # 检查目标端口是否已被其他进程占用（允许自身复用当前端口）
    if detect_port_owner "$port"; then
        if [[ "$CFG_DEPLOY_MODE" != "standalone" || "$CFG_PORT" != "$port" ]]; then
            err "端口 ${port} 已被占用: ${PORT_OWNER_SUMMARY}，请更换其他端口。"
            return 1
        fi
    fi

    # 安装 nginx 二进制，但不启动会抢占 80 端口的系统默认 nginx 服务
    ensure_nginx binary-only || return 1

    local nginx_bin
    nginx_bin="$(command -v nginx)"
    local conf_file="${HEART_CONFIG_DIR}/nginx-standalone.conf"
    local pidfile="${HEART_CONFIG_DIR}/heart-nginx.pid"
    mkdir -p "$HEART_CONFIG_DIR"

    local listen_line="        listen ${bind_addr}:${port};"
    if [[ "$bind_addr" == "0.0.0.0" ]]; then
        listen_line="        listen ${port};"
    fi

    cat > "$conf_file" <<EOF
# Managed by Heart CLI (Standalone Custom Port Mode)
worker_processes auto;
pid ${pidfile};
error_log ${HEART_LOG_DIR}/heart-nginx-error.log warn;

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

        root ${CFG_WEB_DIR};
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
        return 1
    fi

    # 先清理其他模式，确保不留脏配置
    cleanup_other_deploy_modes "standalone"

    if has_systemd; then
        local unit_file="${HEART_SYSTEMD_DIR}/${HEART_STANDALONE_SERVICE}.service"
        cat > "$unit_file" <<EOF
[Unit]
Description=Heart Standalone Static Web Service (port ${port})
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
        systemctl enable "${HEART_STANDALONE_SERVICE}" >/dev/null 2>&1 || true
        if ! systemctl restart "${HEART_STANDALONE_SERVICE}"; then
            err "独立服务 ${HEART_STANDALONE_SERVICE} 启动失败！"
            return 1
        fi
    else
        # 非 systemd 环境直接以独立 nginx 进程启动
        if [[ -f "$pidfile" ]]; then
            local old_pid
            old_pid="$(cat "$pidfile" 2>/dev/null || true)"
            [[ -n "$old_pid" ]] && kill "$old_pid" >/dev/null 2>&1 || true
            sleep 0.2
        fi
        "$nginx_bin" -c "$conf_file" || return 1
    fi

    if ! standalone_is_active; then
        err "独立服务未能正常运行，请检查端口 ${port} 或 ${HEART_LOG_DIR}/heart-nginx-error.log。"
        return 1
    fi

    if [[ "$bind_addr" == "0.0.0.0" ]]; then
        open_firewall_ports "$port"
    fi

    CFG_DEPLOY_MODE="standalone"
    CFG_DOMAIN="$domain"
    CFG_PORT="$port"
    CFG_BIND_ADDR="$bind_addr"
    CFG_STANDALONE_CONF="$conf_file"
    CFG_HTTPS="no"
    CFG_CERT_MANAGED="no"
    save_config

    echo
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
    ok "Heart 已在独立端口启动（完全不影响现有 80/443 网站）！"
    if [[ "$bind_addr" == "127.0.0.1" ]]; then
        printf '  本地监听: %bhttp://127.0.0.1:%s%b\n' "$C_BOLD$C_CYAN" "$CFG_PORT" "$C_RESET"
    else
        printf '  访问地址: %bhttp://%s:%s%b\n' "$C_BOLD$C_CYAN" "$CFG_DOMAIN" "$CFG_PORT" "$C_RESET"
    fi
    printf '  站点目录: %s\n' "$CFG_WEB_DIR"
    printf '  反代目标: http://127.0.0.1:%s\n' "$CFG_PORT"
    printf '%b--------------------------------------------------%b\n' "$C_DIM" "$C_RESET"
    echo "  如需用你现有的反代/面板绑定 https://${CFG_DOMAIN}，直接反代到："
    echo "    http://127.0.0.1:${CFG_PORT}"
    echo "  或直接建静态站点指向目录：${CFG_WEB_DIR}"
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
}

deploy_via_static() {
    local domain="$1"

    cleanup_other_deploy_modes "static"

    CFG_DEPLOY_MODE="static"
    CFG_DOMAIN="$domain"
    CFG_PORT="80"
    CFG_BIND_ADDR="0.0.0.0"
    CFG_HTTPS="no"
    CFG_CERT_MANAGED="no"
    save_config

    echo
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
    ok "Heart 静态站点文件已就绪（不影响现有 Web 服务）！"
    printf '  目标域名: %b%s%b\n' "$C_BOLD$C_CYAN" "$CFG_DOMAIN" "$C_RESET"
    printf '  站点目录: %b%s%b\n' "$C_BOLD$C_CYAN" "$CFG_WEB_DIR" "$C_RESET"
    printf '%b--------------------------------------------------%b\n' "$C_DIM" "$C_RESET"
    echo "  在你现有的网站面板（1Panel / 宝塔 / OpenResty / Nginx / Caddy）中新增静态站点："
    echo "    域名: ${CFG_DOMAIN}"
    echo "    根目录: ${CFG_WEB_DIR}"
    echo "  之后执行 heart update 仍可一键同步最新页面文件。"
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
}

# ==============================================================================
# 子命令实现
# ==============================================================================

cmd_deploy() {
    require_root deploy "$@"
    load_config

    local input_domain=""
    local opt_https="ask"
    local non_interactive="no"
    local opt_mode=""
    local opt_port=""
    local opt_bind="0.0.0.0"

    while [[ $# -gt 0 ]]; do
        case "$1" in
            --no-https|--http-only)
                opt_https="no"
                shift
                ;;
            --https)
                opt_https="yes"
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
                shift 2
                ;;
            --port)
                [[ $# -lt 2 ]] && { err "参数 --port 需要端口号"; return 1; }
                opt_port="$2"
                [[ -z "$opt_mode" && "$opt_port" != "80" ]] && opt_mode="standalone"
                shift 2
                ;;
            --bind)
                [[ $# -lt 2 ]] && { err "参数 --bind 需要监听地址"; return 1; }
                opt_bind="$2"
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

    echo
    printf '%b=== 一键部署域名 ===%b\n' "$C_BOLD$C_MAGENTA" "$C_RESET"
    if [[ -n "$CFG_DOMAIN" ]]; then
        info "当前已配置域名: ${CFG_DOMAIN}（模式: ${CFG_DEPLOY_MODE:-nginx}，输入新域名将自动更新配置）"
    fi

    if [[ -z "$input_domain" ]]; then
        if ! has_tty; then
            err "非交互环境下请传入域名，例如: heart deploy love.example.com"
            return 1
        fi
        while true; do
            tty_read "请输入要绑定的域名（例如 love.example.com，输入 q 取消）: " input_domain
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

    # 确保源码和静态文件就绪
    ensure_repo || return 1
    sync_site_files || return 1

    # 如果用户未显式指定模式，自动检测 80 端口是否被其他网站占用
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
                    echo "请使用自定义端口模式：heart deploy ${input_domain} --port 8080" >&2
                    echo "或仅静态文件模式：    heart deploy ${input_domain} --mode static" >&2
                    return 1
                fi
            else
                local can_caddy="no" can_apache="no"
                [[ "$PORT_OWNER_PROC" == "caddy" && -f "$HEART_CADDYFILE" ]] && can_caddy="yes"
                [[ "$PORT_OWNER_PROC" == "apache2" && -d "${HEART_APACHE_ETC_DIR}/sites-available" ]] && can_apache="yes"

                echo "请选择共存部署方式："
                if [[ "$can_caddy" == "yes" ]]; then
                    printf '  %b1.%b [推荐] 直接接入现有 Caddy（自动配置域名与 HTTPS，不影响其他站点）\n' "$C_GREEN" "$C_RESET"
                    printf '  %b2.%b 独立端口模式（启动隔离服务监听自定义端口，如 8080，供反代或直连）\n' "$C_CYAN" "$C_RESET"
                    printf '  %b3.%b 仅静态文件模式（同步到 %s，由你自己在现有面板/配置中挂载）\n' "$C_BLUE" "$C_RESET" "$CFG_WEB_DIR"
                    printf '  %b0.%b 取消部署\n' "$C_DIM" "$C_RESET"
                    local mchoice=""
                    tty_read "请输入选项 [1-3, 0取消，默认 1]: " mchoice
                    case "${mchoice:-1}" in
                        1) opt_mode="caddy" ;;
                        2) opt_mode="standalone" ;;
                        3) opt_mode="static" ;;
                        0|q|Q) info "已取消部署。"; return 0 ;;
                        *) err "无效选项。"; return 1 ;;
                    esac
                elif [[ "$can_apache" == "yes" ]]; then
                    printf '  %b1.%b [推荐] 直接接入现有 Apache2（新增独立虚拟主机 + HTTPS，不影响其他站点）\n' "$C_GREEN" "$C_RESET"
                    printf '  %b2.%b 独立端口模式（启动隔离服务监听自定义端口，如 8080，供反代或直连）\n' "$C_CYAN" "$C_RESET"
                    printf '  %b3.%b 仅静态文件模式（同步到 %s，由你自己在现有面板/配置中挂载）\n' "$C_BLUE" "$C_RESET" "$CFG_WEB_DIR"
                    printf '  %b0.%b 取消部署\n' "$C_DIM" "$C_RESET"
                    local mchoice=""
                    tty_read "请输入选项 [1-3, 0取消，默认 1]: " mchoice
                    case "${mchoice:-1}" in
                        1) opt_mode="apache" ;;
                        2) opt_mode="standalone" ;;
                        3) opt_mode="static" ;;
                        0|q|Q) info "已取消部署。"; return 0 ;;
                        *) err "无效选项。"; return 1 ;;
                    esac
                else
                    printf '  %b1.%b [推荐] 独立端口模式（启动隔离服务监听自定义端口，如 8080，不占用 80/443）\n' "$C_GREEN" "$C_RESET"
                    printf '  %b2.%b 仅静态文件模式（同步到 %s，直接在 1Panel/宝塔/OpenResty/反代 中绑定该目录）\n' "$C_CYAN" "$C_RESET" "$CFG_WEB_DIR"
                    printf '  %b0.%b 取消部署\n' "$C_DIM" "$C_RESET"
                    local mchoice=""
                    tty_read "请输入选项 [1-2, 0取消，默认 1]: " mchoice
                    case "${mchoice:-1}" in
                        1) opt_mode="standalone" ;;
                        2) opt_mode="static" ;;
                        0|q|Q) info "已取消部署。"; return 0 ;;
                        *) err "无效选项。"; return 1 ;;
                    esac
                fi
            fi
        else
            opt_mode="nginx"
        fi
    fi

    case "$opt_mode" in
        nginx)
            deploy_via_nginx "$input_domain" "$opt_https" "$non_interactive"
            ;;
        caddy)
            deploy_via_caddy "$input_domain" "$opt_https"
            ;;
        apache)
            deploy_via_apache "$input_domain" "$opt_https" "$non_interactive"
            ;;
        standalone)
            if [[ -z "$opt_port" ]]; then
                local default_port="8080"
                [[ "$CFG_DEPLOY_MODE" == "standalone" && -n "$CFG_PORT" && "$CFG_PORT" != "80" ]] && default_port="$CFG_PORT"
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
            deploy_via_standalone "$input_domain" "$opt_port" "$opt_bind"
            ;;
        static)
            deploy_via_static "$input_domain"
            ;;
        *)
            err "不支持的部署模式: ${opt_mode}（可选: nginx, caddy, apache, standalone, static）"
            return 1
            ;;
    esac
}

cmd_ssl() {
    require_root ssl "$@"
    load_config

    if [[ -z "$CFG_DOMAIN" ]]; then
        err "尚未部署域名，请先执行 heart deploy 部署域名。"
        return 1
    fi

    echo
    printf '%b=== 申请 / 续签 SSL 证书 (%s) ===%b\n' "$C_BOLD$C_MAGENTA" "$CFG_DOMAIN" "$C_RESET"

    case "${CFG_DEPLOY_MODE:-nginx}" in
        caddy)
            info "当前为 Caddy 模式，Caddy 会自动签发和续签 ${CFG_DOMAIN} 的 HTTPS 证书，无需手动操作。"
            if ! caddy_is_active; then
                warn "检测到 Caddy 未运行，请检查 systemctl status caddy。"
                return 1
            fi
            ok "Caddy 运行正常。"
            return 0
            ;;
        standalone|static)
            warn "当前为 ${CFG_DEPLOY_MODE} 模式（不占用 80/443 端口），HTTPS 证书应由你现有的前端反代 / 面板（1Panel / 宝塔 / Caddy / Nginx）负责签发。"
            return 0
            ;;
        apache)
            if ! apache_is_active; then
                err "Apache2 未运行，请先检查 Apache2 服务状态。"
                return 1
            fi
            if [[ "$CFG_HTTPS" == "yes" ]] && command -v certbot >/dev/null 2>&1 && [[ -d "/etc/letsencrypt/live/${CFG_DOMAIN}" ]]; then
                info "检测到已有证书，正在执行 certbot renew..."
                if certbot renew --cert-name "$CFG_DOMAIN"; then
                    has_systemd && systemctl reload apache2 >/dev/null 2>&1 || true
                    ok "证书续签检查完成！"
                    return 0
                fi
            fi
            setup_https_for_domain "$CFG_DOMAIN" "no" "apache"
            save_config
            ;;
        nginx|*)
            if is_port_80_conflict; then
                err "80 端口当前被 ${PORT_OWNER_SUMMARY} 占用，系统 Nginx 无法启动，Certbot HTTP-01 无法签发证书。"
                warn "请重新运行 heart deploy ${CFG_DOMAIN}，选择与现有 Web 服务共存的模式（Caddy / Apache / 独立端口 / 静态目录）。"
                return 1
            fi
            if ! nginx_is_active; then
                info "Nginx 未运行，尝试启动 Nginx..."
                if ! nginx_enable_and_start || ! nginx_is_active; then
                    err "Nginx 启动失败，无法继续申请 SSL 证书。"
                    return 1
                fi
            fi
            if [[ "$CFG_HTTPS" == "yes" ]] && command -v certbot >/dev/null 2>&1 && [[ -d "/etc/letsencrypt/live/${CFG_DOMAIN}" ]]; then
                info "检测到已有证书，正在执行 certbot renew..."
                if certbot renew --cert-name "$CFG_DOMAIN"; then
                    nginx_reload || true
                    ok "证书续签检查完成！"
                    return 0
                fi
                warn "直接续签未成功，尝试重新为 ${CFG_DOMAIN} 配置证书..."
            fi
            setup_https_for_domain "$CFG_DOMAIN" "no" "nginx"
            save_config
            ;;
    esac
}

cmd_update() {
    require_root update "$@"
    load_config

    echo
    printf '%b=== 拉取 Heart 最新更新 ===%b\n' "$C_BOLD$C_MAGENTA" "$C_RESET"

    if ! command -v git >/dev/null 2>&1; then
        info "正在安装 git..."
        pkg_install git || return 1
    fi

    local old_hash="" new_hash=""
    if [[ -d "${CFG_REPO_DIR}/.git" ]]; then
        old_hash="$(git -C "$CFG_REPO_DIR" rev-parse --short HEAD 2>/dev/null || true)"
        info "正在从远程拉取最新代码 (${CFG_REPO_URL} @ ${CFG_BRANCH})..."
        git -C "$CFG_REPO_DIR" fetch --depth=1 origin "$CFG_BRANCH" || return 1
        git -C "$CFG_REPO_DIR" reset --hard FETCH_HEAD >/dev/null || return 1
    else
        ensure_repo || return 1
    fi

    new_hash="$(git -C "$CFG_REPO_DIR" rev-parse --short HEAD 2>/dev/null || echo "unknown")"

    sync_site_files || return 1

    if [[ -f "${CFG_REPO_DIR}/heart.sh" ]]; then
        mkdir -p "$(dirname "$HEART_BIN_PATH")"
        install -m 755 "${CFG_REPO_DIR}/heart.sh" "$HEART_BIN_PATH"
        ok "全局命令 ${HEART_BIN_PATH} 已同步至最新"
    fi

    save_config

    echo
    if [[ -n "$old_hash" && "$old_hash" == "$new_hash" ]]; then
        ok "当前已是最新版本 (${new_hash})，静态文件与命令已重新校验同步。"
    else
        ok "更新完成: ${old_hash:-首次安装} -> ${new_hash}"
        local commit_msg
        commit_msg="$(git -C "$CFG_REPO_DIR" log -1 --format='%s (%cs)' 2>/dev/null || true)"
        if [[ -n "$commit_msg" ]]; then
            info "最新提交: ${commit_msg}"
        fi
    fi
}

cmd_status() {
    load_config

    local ver svc_state site_files_ok="完整" f cert_info="未配置" conf_path="未生成"
    ver="$(get_local_version)"
    svc_state="$(get_web_service_label)"

    for f in "${HEART_SITE_FILES[@]}"; do
        if [[ ! -f "${CFG_WEB_DIR}/${f}" ]]; then
            site_files_ok="${C_YELLOW}不完整 (缺少 ${f})${C_RESET}"
            break
        fi
    done

    case "${CFG_DEPLOY_MODE:-}" in
        caddy)
            conf_path="${CFG_CADDYFILE:-$HEART_CADDYFILE}"
            if [[ "$CFG_HTTPS" == "yes" ]]; then
                cert_info="${C_GREEN}由 Caddy 自动托管${C_RESET}"
            fi
            ;;
        apache)
            conf_path="${CFG_APACHE_CONF:-未生成}"
            ;;
        standalone)
            conf_path="${CFG_STANDALONE_CONF:-未生成}"
            cert_info="由前端反代负责 (独立端口 ${CFG_BIND_ADDR}:${CFG_PORT})"
            ;;
        static)
            conf_path="由现有 Web 服务托管"
            cert_info="由现有 Web 服务负责"
            ;;
        *)
            conf_path="${CFG_NGINX_CONF:-未生成}"
            ;;
    esac

    if [[ "$cert_info" == "未配置" && -n "$CFG_DOMAIN" && -f "/etc/letsencrypt/live/${CFG_DOMAIN}/fullchain.pem" ]] && command -v openssl >/dev/null 2>&1; then
        local enddate
        enddate="$(openssl x509 -enddate -noout -in "/etc/letsencrypt/live/${CFG_DOMAIN}/fullchain.pem" 2>/dev/null | cut -d= -f2- || true)"
        if [[ -n "$enddate" ]]; then
            cert_info="${C_GREEN}有效${C_RESET} (到期: ${enddate})"
        else
            cert_info="${C_GREEN}已配置${C_RESET}"
        fi
    elif [[ "$cert_info" == "未配置" && "$CFG_HTTPS" == "yes" ]]; then
        cert_info="${C_GREEN}已启用${C_RESET}"
    fi

    echo
    printf '%b==================================================%b\n' "$C_MAGENTA" "$C_RESET"
    printf '  %bHeart 运行状态%b\n' "$C_BOLD" "$C_RESET"
    printf '%b--------------------------------------------------%b\n' "$C_DIM" "$C_RESET"
    printf '  当前版本 : %s\n' "$ver"
    printf '  部署模式 : %s\n' "${CFG_DEPLOY_MODE:-未部署}"
    if [[ -n "$CFG_DOMAIN" ]]; then
        if [[ "$CFG_DEPLOY_MODE" == "standalone" ]]; then
            if [[ "$CFG_BIND_ADDR" == "127.0.0.1" ]]; then
                printf '  访问地址 : %bhttp://127.0.0.1:%s%b (目标域名: %s)\n' "$C_CYAN" "$CFG_PORT" "$C_RESET" "$CFG_DOMAIN"
            else
                printf '  访问地址 : %bhttp://%s:%s%b\n' "$C_CYAN" "$CFG_DOMAIN" "$CFG_PORT" "$C_RESET"
            fi
        elif [[ "$CFG_DEPLOY_MODE" == "static" ]]; then
            printf '  目标域名 : %b%s%b (静态目录模式)\n' "$C_CYAN" "$CFG_DOMAIN" "$C_RESET"
        elif [[ "$CFG_HTTPS" == "yes" ]]; then
            printf '  访问地址 : %bhttps://%s%b\n' "$C_CYAN" "$CFG_DOMAIN" "$C_RESET"
        else
            printf '  访问地址 : %bhttp://%s%b\n' "$C_CYAN" "$CFG_DOMAIN" "$C_RESET"
        fi
    else
        printf '  访问地址 : %b未绑定域名%b\n' "$C_YELLOW" "$C_RESET"
    fi
    printf '  SSL 证书 : %b\n' "$cert_info"
    printf '  Web 服务 : %b\n' "$svc_state"
    printf '  配置文件 : %s\n' "$conf_path"
    printf '  站点目录 : %s (%b)\n' "$CFG_WEB_DIR" "$site_files_ok"
    printf '  源码目录 : %s\n' "$CFG_REPO_DIR"
    printf '  命令路径 : %s\n' "$HEART_BIN_PATH"
    printf '%b==================================================%b\n' "$C_MAGENTA" "$C_RESET"
}

cmd_uninstall() {
    require_root uninstall "$@"
    load_config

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

    echo
    printf '%b=== 完全卸载 Heart ===%b\n' "$C_BOLD$C_RED" "$C_RESET"
    echo "即将清理以下 Heart 专属内容（不会影响你服务器上的其他网站）："
    echo "  - Heart 站点配置 / 独立服务 (Nginx / Caddy 托管块 / Apache / heart-web.service)"
    if [[ -n "$CFG_DOMAIN" && "$CFG_CERT_MANAGED" == "yes" ]]; then
        echo "  - 域名 ${CFG_DOMAIN} 的 SSL 证书 (Certbot)"
    fi
    echo "  - 站点文件目录 (${CFG_WEB_DIR})"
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

    # 1. 移除所有模式可能存在的 Heart 配置与独立服务
    info "正在清理 Heart 站点配置与服务..."
    remove_nginx_site_configs
    remove_caddy_managed_block
    remove_apache_site_configs
    remove_standalone_service

    # 2. 删除由 Heart 申请的 SSL 证书
    if [[ -n "$CFG_DOMAIN" && "$CFG_CERT_MANAGED" == "yes" ]] && command -v certbot >/dev/null 2>&1; then
        local del_cert="yes"
        if [[ "$force_yes" != "yes" ]] && has_tty; then
            local ans=""
            tty_read "是否同时删除域名 ${CFG_DOMAIN} 的 SSL 证书？[Y/n]: " ans
            [[ "$ans" =~ ^[Nn]$ ]] && del_cert="no"
        fi
        if [[ "$del_cert" == "yes" ]]; then
            info "正在删除 SSL 证书 (${CFG_DOMAIN})..."
            certbot delete --cert-name "$CFG_DOMAIN" --non-interactive >/dev/null 2>&1 || true
        fi
    fi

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

    # 4. 清理站点目录、源码目录、配置目录及全局命令
    if [[ -d "$CFG_WEB_DIR" ]]; then
        info "正在删除站点目录 ${CFG_WEB_DIR}..."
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
Heart 一键部署管理工具 (https://github.com/VAR7IANT/Heart)

用法:
  heart                         打开交互式管理面板
  heart deploy [域名] [选项]    一键部署 / 更换域名（自动检测 80 端口占用并与现有网站共存）
      --https                   自动申请 HTTPS 证书 (默认)
      --no-https                仅配置 HTTP，跳过证书申请
      --mode <模式>             指定模式: nginx / caddy / apache / standalone / static
      --port <端口>             独立端口模式监听端口 (例如 8080，不占用 80/443)
      --bind <地址>             独立端口模式监听地址 (默认 0.0.0.0，可设为 127.0.0.1)
      -y, --yes                 非交互确认模式
  heart update                  拉取 GitHub 最新源码并同步站点与脚本
  heart status                  查看当前版本、域名、Web 服务与证书状态
  heart ssl                     为已绑定域名申请或续签 HTTPS 证书
  heart uninstall [选项]        完全卸载 Heart 及相关配置（不影响其他网站）
      -y, --yes                 跳过确认直接卸载
      --purge-deps              同时卸载由本脚本安装的 Nginx / Certbot
      --keep-deps               保留 Nginx / Certbot
  heart help                    显示此帮助信息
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
        load_config
        local ver svc_label deploy_label
        ver="$(get_local_version)"
        svc_label="$(get_web_service_label)"

        if [[ -n "$CFG_DOMAIN" ]]; then
            if [[ "$CFG_DEPLOY_MODE" == "standalone" ]]; then
                deploy_label="${C_GREEN}已部署 (独立端口)${C_RESET}  ${C_CYAN}http://${CFG_DOMAIN}:${CFG_PORT}${C_RESET}"
            elif [[ "$CFG_DEPLOY_MODE" == "static" ]]; then
                deploy_label="${C_CYAN}静态目录模式${C_RESET}  ${CFG_DOMAIN} -> ${CFG_WEB_DIR}"
            elif [[ "$CFG_HTTPS" == "yes" ]]; then
                deploy_label="${C_GREEN}已部署 (HTTPS)${C_RESET}  ${C_CYAN}https://${CFG_DOMAIN}${C_RESET}"
            else
                deploy_label="${C_YELLOW}已部署 (HTTP)${C_RESET}   ${C_CYAN}http://${CFG_DOMAIN}${C_RESET}"
            fi
        else
            deploy_label="${C_YELLOW}尚未绑定域名${C_RESET}"
        fi

        echo
        printf '%b==================================================%b\n' "$C_MAGENTA" "$C_RESET"
        printf '        %b♥  Heart 一键部署管理面板  ♥%b\n' "$C_BOLD$C_RED" "$C_RESET"
        printf '%b==================================================%b\n' "$C_MAGENTA" "$C_RESET"
        printf '  当前版本 : %s\n' "$ver"
        printf '  部署状态 : %b\n' "$deploy_label"
        printf '  Web 服务 : %b\n' "$svc_label"
        printf '%b--------------------------------------------------%b\n' "$C_DIM" "$C_RESET"
        printf '  %b1.%b 一键部署 / 更换域名 (自动适配现有 Web 服务)\n' "$C_GREEN" "$C_RESET"
        printf '  %b2.%b 拉取更新 (同步最新源码与脚本)\n' "$C_CYAN" "$C_RESET"
        printf '  %b3.%b 查看当前状态与配置\n' "$C_BLUE" "$C_RESET"
        printf '  %b4.%b 申请 / 续签 SSL 证书\n' "$C_YELLOW" "$C_RESET"
        printf '  %b5.%b 完全卸载 Heart\n' "$C_RED" "$C_RESET"
        printf '  %b0.%b 退出\n' "$C_DIM" "$C_RESET"
        printf '%b==================================================%b\n' "$C_MAGENTA" "$C_RESET"

        local choice=""
        tty_read "请输入选项 [0-5]: " choice
        case "$choice" in
            1)
                cmd_deploy || true
                pause_prompt
                ;;
            2)
                if cmd_update; then
                    if [[ -x "$HEART_BIN_PATH" && -z "${HEART_NO_REEXEC:-}" ]]; then
                        pause_prompt
                        exec "$HEART_BIN_PATH"
                    fi
                fi
                pause_prompt
                ;;
            3)
                cmd_status || true
                pause_prompt
                ;;
            4)
                cmd_ssl || true
                pause_prompt
                ;;
            5)
                cmd_uninstall || true
                pause_prompt
                ;;
            0|q|Q)
                echo "已退出 Heart 管理面板。"
                exit 0
                ;;
            *)
                warn "无效选项，请输入 0-5 之间的数字。"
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
        deploy|domain)
            shift
            cmd_deploy "$@"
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
        uninstall|remove|purge)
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
