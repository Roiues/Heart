#!/usr/bin/env bash
set -euo pipefail

# Heart CLI - 一键部署域名、拉取更新、状态查看与完全卸载管理脚本
# Repository: https://github.com/VAR7IANT/Heart

readonly HEART_DEFAULT_REPO_URL="${HEART_REPO_URL:-https://github.com/VAR7IANT/Heart.git}"
readonly HEART_DEFAULT_BRANCH="${HEART_BRANCH:-main}"
readonly HEART_CONFIG_DIR="${HEART_CONFIG_DIR:-/etc/heart}"
readonly HEART_CONFIG_FILE="${HEART_CONFIG_DIR}/config.env"
readonly HEART_BIN_PATH="${HEART_BIN_PATH:-/usr/local/bin/heart}"
readonly HEART_DEFAULT_REPO_DIR="${HEART_REPO_DIR:-/opt/heart}"
readonly HEART_DEFAULT_WEB_DIR="${HEART_WEB_DIR:-/var/www/heart}"
readonly HEART_NGINX_ETC_DIR="${HEART_NGINX_ETC_DIR:-/etc/nginx}"
readonly HEART_SITE_FILES=("index.html" "style.css" "app.js" "heartbeat.js")

# 运行时配置变量（由 load_config 加载）
CFG_REPO_URL="$HEART_DEFAULT_REPO_URL"
CFG_BRANCH="$HEART_DEFAULT_BRANCH"
CFG_REPO_DIR="$HEART_DEFAULT_REPO_DIR"
CFG_WEB_DIR="$HEART_DEFAULT_WEB_DIR"
CFG_DOMAIN=""
CFG_HTTPS="no"
CFG_NGINX_CONF=""
CFG_NGINX_LINK=""
CFG_INSTALLED_NGINX="no"
CFG_INSTALLED_CERTBOT="no"
CFG_CERT_MANAGED="no"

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

# 加载持久化配置
load_config() {
    if [[ -f "$HEART_CONFIG_FILE" ]]; then
        # 仅解析受信任的键值对，不执行任意命令
        local line key val
        while IFS= read -r line || [[ -n "$line" ]]; do
            [[ -z "$line" || "$line" == \#* ]] && continue
            key="${line%%=*}"
            val="${line#*=}"
            # 去除首尾引号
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
                CFG_NGINX_CONF)        CFG_NGINX_CONF="$val" ;;
                CFG_NGINX_LINK)        CFG_NGINX_LINK="$val" ;;
                CFG_INSTALLED_NGINX)   CFG_INSTALLED_NGINX="$val" ;;
                CFG_INSTALLED_CERTBOT) CFG_INSTALLED_CERTBOT="$val" ;;
                CFG_CERT_MANAGED)      CFG_CERT_MANAGED="$val" ;;
            esac
        done < "$HEART_CONFIG_FILE"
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
CFG_NGINX_CONF="${CFG_NGINX_CONF}"
CFG_NGINX_LINK="${CFG_NGINX_LINK}"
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
    # 去除首尾空白并转小写
    raw="$(printf '%s' "$raw" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')"
    # 去除协议头、路径与端口
    raw="${raw#http://}"
    raw="${raw#https://}"
    raw="${raw%%/*}"
    raw="${raw%%:*}"
    # 去除末尾点号
    raw="${raw%.}"
    printf '%s' "$raw"
}

validate_domain() {
    local domain="$1"
    if [[ -z "$domain" || ${#domain} -gt 253 ]]; then
        return 1
    fi
    # 必须是包含至少一个点号的合法域名，禁止通配符或特殊字符
    if [[ ! "$domain" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]; then
        return 1
    fi
    return 0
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
        pkg_install git
    fi
    info "正在克隆 Heart 仓库至 ${CFG_REPO_DIR}..."
    mkdir -p "$(dirname "$CFG_REPO_DIR")"
    if [[ -d "$CFG_REPO_DIR" ]]; then
        safe_rm_dir "$CFG_REPO_DIR"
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

# Nginx 服务控制辅助函数
nginx_is_active() {
    if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet nginx 2>/dev/null; then
        return 0
    elif command -v rc-service >/dev/null 2>&1 && rc-service nginx status >/dev/null 2>&1; then
        return 0
    elif command -v service >/dev/null 2>&1 && service nginx status >/dev/null 2>&1; then
        return 0
    elif pgrep -x nginx >/dev/null 2>&1; then
        return 0
    fi
    return 1
}

nginx_enable_and_start() {
    if command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]; then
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
        nginx_enable_and_start
        return 0
    fi
    if command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]; then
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
    if command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]; then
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

# 确定 Nginx 虚拟主机配置路径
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

# 写入 Nginx 站点配置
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

# 放行防火墙 80/443 端口（如果检测到防火墙已开启）
open_firewall_ports() {
    if command -v ufw >/dev/null 2>&1; then
        if ufw status 2>/dev/null | grep -qi "Status: active"; then
            info "检测到 UFW 防火墙已启用，正在放行 80 / 443 端口..."
            ufw allow 80/tcp >/dev/null 2>&1 || true
            ufw allow 443/tcp >/dev/null 2>&1 || true
            ok "UFW 已放行 80 / 443 端口"
        fi
    elif command -v firewall-cmd >/dev/null 2>&1; then
        if firewall-cmd --state >/dev/null 2>&1; then
            info "检测到 firewalld 防火墙已启用，正在放行 HTTP / HTTPS..."
            firewall-cmd --permanent --add-service=http >/dev/null 2>&1 || true
            firewall-cmd --permanent --add-service=https >/dev/null 2>&1 || true
            firewall-cmd --reload >/dev/null 2>&1 || true
            ok "firewalld 已放行 HTTP / HTTPS"
        fi
    fi
}

# 确保 Nginx 已安装
ensure_nginx() {
    if command -v nginx >/dev/null 2>&1; then
        return 0
    fi
    info "未检测到 Nginx，正在自动安装..."
    pkg_install nginx
    CFG_INSTALLED_NGINX="yes"
    nginx_enable_and_start
    ok "Nginx 安装并启动完成"
}

# 确保 Certbot 已安装
ensure_certbot() {
    if command -v certbot >/dev/null 2>&1; then
        # 检查 certbot-nginx 插件是否可用
        if certbot plugins 2>/dev/null | grep -qi "nginx"; then
            return 0
        fi
    fi
    info "正在安装 Certbot 及 Nginx SSL 插件..."
    local pm
    pm="$(detect_pkg_manager)"
    case "$pm" in
        apt)
            pkg_install certbot python3-certbot-nginx
            ;;
        dnf|yum)
            if ! pkg_install certbot python3-certbot-nginx 2>/dev/null; then
                info "尝试启用 EPEL 仓库后安装 Certbot..."
                pkg_install epel-release || true
                pkg_install certbot python3-certbot-nginx
            fi
            ;;
        apk)
            pkg_install certbot certbot-nginx
            ;;
        pacman)
            pkg_install certbot certbot-nginx
            ;;
        *)
            err "无法自动安装 Certbot，请手动安装 certbot 与 nginx 插件"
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

# 申请或配置 HTTPS 证书
setup_https_for_domain() {
    local domain="$1"
    local non_interactive="${2:-no}"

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

    if ! ensure_certbot; then
        warn "Certbot 安装失败，保留 HTTP 访问。"
        CFG_HTTPS="no"
        return 1
    fi

    local email=""
    if [[ "$non_interactive" != "yes" ]] && has_tty; then
        tty_read "请输入证书到期提醒邮箱（直接回车跳过）: " email
    fi

    local certbot_args=(
        --nginx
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
        # 开启自动续签定时器（如系统使用 systemd）
        if command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]; then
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

# 移除 Heart 相关的 Nginx 站点配置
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

    if [[ $removed -eq 1 ]] && command -v nginx >/dev/null 2>&1; then
        if nginx -t >/dev/null 2>&1; then
            nginx_reload || true
        else
            warn "移除 Heart 配置后 nginx -t 检测存在其他配置问题，请手动检查 nginx 配置。"
        fi
    fi
}

# 统计除 Heart 与 default 之外是否还有其他 Nginx 站点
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
# 子命令实现
# ==============================================================================

cmd_deploy() {
    require_root deploy "$@"
    load_config

    local input_domain=""
    local opt_https="ask"
    local non_interactive="no"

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
        info "当前已配置域名: ${CFG_DOMAIN}（输入新域名将自动替换配置）"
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
    ensure_repo
    sync_site_files

    # 确保 Nginx 就绪
    ensure_nginx

    # 备份旧配置路径以便回滚或切换域名清理
    local old_conf="$CFG_NGINX_CONF"
    local old_link="$CFG_NGINX_LINK"
    local old_domain="$CFG_DOMAIN"

    detect_nginx_conf_paths

    # 备份已有配置用于出错回滚
    local backup_conf=""
    if [[ -f "$CFG_NGINX_CONF" ]]; then
        backup_conf="$(mktemp)"
        cp -a "$CFG_NGINX_CONF" "$backup_conf"
    fi

    # 如果配置路径发生了变化，先清理旧路径
    if [[ -n "$old_link" && "$old_link" != "$CFG_NGINX_LINK" ]]; then
        rm -f -- "$old_link"
    fi
    if [[ -n "$old_conf" && "$old_conf" != "$CFG_NGINX_CONF" ]]; then
        rm -f -- "$old_conf"
    fi

    info "正在生成 Nginx 站点配置 (${CFG_NGINX_CONF})..."
    write_nginx_http_config "$input_domain"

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

    nginx_reload
    open_firewall_ports

    # 如果更换了域名，标记旧证书不再归属当前域名（提示用户）
    if [[ -n "$old_domain" && "$old_domain" != "$input_domain" ]]; then
        CFG_HTTPS="no"
        CFG_CERT_MANAGED="no"
    fi

    CFG_DOMAIN="$input_domain"
    save_config
    ok "Nginx HTTP 配置已生效: http://${CFG_DOMAIN}"

    # 处理 HTTPS 证书申请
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
        setup_https_for_domain "$CFG_DOMAIN" "$non_interactive" || true
        save_config
    else
        CFG_HTTPS="no"
        save_config
    fi

    echo
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
    ok "Heart 部署完成！"
    if [[ "$CFG_HTTPS" == "yes" ]]; then
        printf '  访问地址: %bhttps://%s%b\n' "$C_BOLD$C_CYAN" "$CFG_DOMAIN" "$C_RESET"
    else
        printf '  访问地址: %bhttp://%s%b\n' "$C_BOLD$C_CYAN" "$CFG_DOMAIN" "$C_RESET"
    fi
    printf '  站点目录: %s\n' "$CFG_WEB_DIR"
    printf '  配置文件: %s\n' "$CFG_NGINX_CONF"
    printf '%b==================================================%b\n' "$C_GREEN" "$C_RESET"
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

    if [[ "$CFG_HTTPS" == "yes" ]] && command -v certbot >/dev/null 2>&1 && [[ -d "/etc/letsencrypt/live/${CFG_DOMAIN}" ]]; then
        info "检测到已有证书，正在执行 certbot renew..."
        if certbot renew --cert-name "$CFG_DOMAIN"; then
            nginx_reload || true
            ok "证书续签检查完成！"
            return 0
        fi
        warn "直接续签未成功，尝试重新为 ${CFG_DOMAIN} 配置证书..."
    fi

    setup_https_for_domain "$CFG_DOMAIN" "no"
    save_config
}

cmd_update() {
    require_root update "$@"
    load_config

    echo
    printf '%b=== 拉取 Heart 最新更新 ===%b\n' "$C_BOLD$C_MAGENTA" "$C_RESET"

    if ! command -v git >/dev/null 2>&1; then
        info "正在安装 git..."
        pkg_install git
    fi

    local old_hash="" new_hash=""
    if [[ -d "${CFG_REPO_DIR}/.git" ]]; then
        old_hash="$(git -C "$CFG_REPO_DIR" rev-parse --short HEAD 2>/dev/null || true)"
        info "正在从远程拉取最新代码 (${CFG_REPO_URL} @ ${CFG_BRANCH})..."
        git -C "$CFG_REPO_DIR" fetch --depth=1 origin "$CFG_BRANCH"
        git -C "$CFG_REPO_DIR" reset --hard FETCH_HEAD >/dev/null
    else
        ensure_repo
    fi

    new_hash="$(git -C "$CFG_REPO_DIR" rev-parse --short HEAD 2>/dev/null || echo "unknown")"

    # 同步站点静态文件
    sync_site_files

    # 同步更新 heart 全局命令自身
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
        [[ -n "$commit_msg" ]] && info "最新提交: ${commit_msg}"
    fi
}

cmd_status() {
    load_config

    local ver nginx_state site_files_ok="完整" f cert_info="未配置"
    ver="$(get_local_version)"

    if ! command -v nginx >/dev/null 2>&1; then
        nginx_state="${C_YELLOW}未安装${C_RESET}"
    elif nginx_is_active; then
        nginx_state="${C_GREEN}运行中${C_RESET}"
    else
        nginx_state="${C_RED}未运行${C_RESET}"
    fi

    for f in "${HEART_SITE_FILES[@]}"; do
        if [[ ! -f "${CFG_WEB_DIR}/${f}" ]]; then
            site_files_ok="${C_YELLOW}不完整 (缺少 ${f})${C_RESET}"
            break
        fi
    done

    if [[ -n "$CFG_DOMAIN" && -f "/etc/letsencrypt/live/${CFG_DOMAIN}/fullchain.pem" ]] && command -v openssl >/dev/null 2>&1; then
        local enddate
        enddate="$(openssl x509 -enddate -noout -in "/etc/letsencrypt/live/${CFG_DOMAIN}/fullchain.pem" 2>/dev/null | cut -d= -f2- || true)"
        if [[ -n "$enddate" ]]; then
            cert_info="${C_GREEN}有效${C_RESET} (到期: ${enddate})"
        else
            cert_info="${C_GREEN}已配置${C_RESET}"
        fi
    elif [[ "$CFG_HTTPS" == "yes" ]]; then
        cert_info="${C_GREEN}已启用${C_RESET}"
    fi

    echo
    printf '%b==================================================%b\n' "$C_MAGENTA" "$C_RESET"
    printf '  %bHeart 运行状态%b\n' "$C_BOLD" "$C_RESET"
    printf '%b--------------------------------------------------%b\n' "$C_DIM" "$C_RESET"
    printf '  当前版本 : %s\n' "$ver"
    if [[ -n "$CFG_DOMAIN" ]]; then
        if [[ "$CFG_HTTPS" == "yes" ]]; then
            printf '  访问地址 : %bhttps://%s%b\n' "$C_CYAN" "$CFG_DOMAIN" "$C_RESET"
        else
            printf '  访问地址 : %bhttp://%s%b\n' "$C_CYAN" "$CFG_DOMAIN" "$C_RESET"
        fi
    else
        printf '  访问地址 : %b未绑定域名%b\n' "$C_YELLOW" "$C_RESET"
    fi
    printf '  SSL 证书 : %b\n' "$cert_info"
    printf '  Nginx    : %b\n' "$nginx_state"
    printf '  Nginx配置: %s\n' "${CFG_NGINX_CONF:-未生成}"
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
    echo "即将清理以下内容："
    echo "  - Heart Nginx 站点配置 (${CFG_NGINX_CONF:-默认路径})"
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

    # 1. 移除 Nginx 站点配置并重载
    info "正在移除 Nginx 站点配置..."
    remove_nginx_site_configs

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
                    apt|dnf|yum) pkg_remove certbot python3-certbot-nginx ;;
                    apk|pacman)  pkg_remove certbot certbot-nginx ;;
                esac
            fi
            if [[ "$CFG_INSTALLED_NGINX" == "yes" ]]; then
                info "正在停止并卸载 Nginx..."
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
  heart deploy [域名] [选项]    一键部署 / 更换域名 (自动配置 Nginx + HTTPS)
      --https                   自动申请 HTTPS 证书 (默认)
      --no-https                仅配置 HTTP，跳过证书申请
      -y, --yes                 非交互确认模式
  heart update                  拉取 GitHub 最新源码并同步站点与脚本
  heart status                  查看当前版本、域名、Nginx 与证书状态
  heart ssl                     为已绑定域名申请或续签 HTTPS 证书
  heart uninstall [选项]        完全卸载 Heart 及相关配置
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
        local ver nginx_label deploy_label
        ver="$(get_local_version)"

        if ! command -v nginx >/dev/null 2>&1; then
            nginx_label="${C_YELLOW}未安装${C_RESET}"
        elif nginx_is_active; then
            nginx_label="${C_GREEN}运行中${C_RESET}"
        else
            nginx_label="${C_RED}未运行${C_RESET}"
        fi

        if [[ -n "$CFG_DOMAIN" ]]; then
            if [[ "$CFG_HTTPS" == "yes" ]]; then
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
        printf '  Nginx    : %b\n' "$nginx_label"
        printf '%b--------------------------------------------------%b\n' "$C_DIM" "$C_RESET"
        printf '  %b1.%b 一键部署 / 更换域名 (Nginx + 自动 HTTPS)\n' "$C_GREEN" "$C_RESET"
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
                cmd_update || true
                # 若脚本自身已更新，重新 exec 新版本以加载新菜单逻辑
                if [[ -x "$HEART_BIN_PATH" && -z "${HEART_NO_REEXEC:-}" ]]; then
                    pause_prompt
                    exec "$HEART_BIN_PATH"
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
