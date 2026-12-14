#!/usr/bin/env bash
set -euo pipefail

# Heart 一键安装脚本
# 用法:
#   bash <(curl -fsSL https://raw.githubusercontent.com/VAR7IANT/Heart/main/install.sh)
#   curl -fsSL https://raw.githubusercontent.com/VAR7IANT/Heart/main/install.sh | sudo bash
#   bash <(curl -fsSL https://raw.githubusercontent.com/VAR7IANT/Heart/main/install.sh) --domain love.example.com

HEART_REPO_URL="${HEART_REPO_URL:-https://github.com/VAR7IANT/Heart.git}"
HEART_BRANCH="${HEART_BRANCH:-main}"
HEART_REPO_DIR="${HEART_REPO_DIR:-/opt/heart}"
HEART_WEB_DIR="${HEART_WEB_DIR:-/var/www/heart}"
HEART_CONFIG_DIR="${HEART_CONFIG_DIR:-/etc/heart}"
HEART_CONFIG_FILE="${HEART_CONFIG_DIR}/config.env"
HEART_BIN_PATH="${HEART_BIN_PATH:-/usr/local/bin/heart}"
HEART_SITE_FILES=("index.html" "style.css" "app.js" "heartbeat.js")

if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
    C_RESET=$'\033[0m'
    C_BOLD=$'\033[1m'
    C_RED=$'\033[31m'
    C_GREEN=$'\033[32m'
    C_YELLOW=$'\033[33m'
    C_MAGENTA=$'\033[35m'
    C_CYAN=$'\033[36m'
else
    C_RESET="" C_BOLD="" C_RED="" C_GREEN="" C_YELLOW="" C_MAGENTA="" C_CYAN=""
fi

info() { printf '%b[信息]%b %s\n' "$C_CYAN" "$C_RESET" "$*"; }
ok()   { printf '%b[成功]%b %s\n' "$C_GREEN" "$C_RESET" "$*"; }
warn() { printf '%b[警告]%b %s\n' "$C_YELLOW" "$C_RESET" "$*"; }
err()  { printf '%b[错误]%b %s\n' "$C_RED" "$C_RESET" "$*" >&2; }

has_tty() {
    [[ -t 0 ]] || ( exec </dev/tty ) 2>/dev/null
}

require_root() {
    if [[ "${HEART_SKIP_ROOT_CHECK:-0}" == "1" ]]; then
        return 0
    fi
    if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
        if [[ -f "${0:-}" && ! -p "${0:-}" && "${0:-}" != /dev/fd/* ]] && command -v sudo >/dev/null 2>&1; then
            info "需要管理员权限，正在通过 sudo 重新运行..."
            exec sudo -E bash "$0" "$@"
        fi
        err "请使用 root 权限运行安装脚本，例如："
        echo "  curl -fsSL https://raw.githubusercontent.com/VAR7IANT/Heart/main/install.sh | sudo bash" >&2
        exit 1
    fi
}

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

install_base_deps() {
    local missing=()
    command -v git >/dev/null 2>&1  || missing+=(git)
    command -v curl >/dev/null 2>&1 || missing+=(curl)

    if [[ ${#missing[@]} -eq 0 ]]; then
        return 0
    fi

    info "正在安装基础依赖: ${missing[*]}..."
    local pm
    pm="$(detect_pkg_manager)"
    case "$pm" in
        apt)
            DEBIAN_FRONTEND=noninteractive apt-get update -qq
            DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "${missing[@]}" ca-certificates
            ;;
        dnf)
            dnf install -y -q "${missing[@]}" ca-certificates
            ;;
        yum)
            yum install -y -q "${missing[@]}" ca-certificates
            ;;
        apk)
            apk add --no-cache "${missing[@]}" ca-certificates
            ;;
        pacman)
            pacman -Sy --noconfirm --needed "${missing[@]}" ca-certificates
            ;;
        *)
            err "未识别的包管理器，请先手动安装: ${missing[*]}"
            exit 1
            ;;
    esac
}

init_config_if_missing() {
    if [[ -f "$HEART_CONFIG_FILE" ]]; then
        return 0
    fi
    mkdir -p "$HEART_CONFIG_DIR"
    chmod 755 "$HEART_CONFIG_DIR"
    cat > "$HEART_CONFIG_FILE" <<EOF
# Heart 全局配置文件
CFG_REPO_URL="${HEART_REPO_URL}"
CFG_CLI_BRANCH="${HEART_BRANCH}"
CFG_REPO_DIR="${HEART_REPO_DIR}"
CFG_WEB_DIR="${HEART_WEB_DIR}"
CFG_INSTALLED_NGINX="no"
CFG_INSTALLED_CERTBOT="no"
CFG_MIGRATED_MULTISITE="yes"
EOF
    chmod 644 "$HEART_CONFIG_FILE"
}

main() {
    local orig_args=("$@")
    local domain=""
    local no_menu="no"
    local deploy_extra_args=()

    while [[ $# -gt 0 ]]; do
        case "$1" in
            -d|--domain)
                if [[ $# -lt 2 ]]; then
                    err "参数 $1 需要提供域名"
                    exit 1
                fi
                domain="$2"
                shift 2
                ;;
            -b|--branch)
                if [[ $# -lt 2 ]]; then
                    err "参数 $1 需要提供分支名"
                    exit 1
                fi
                deploy_extra_args+=("--branch" "$2")
                shift 2
                ;;
            --mode)
                if [[ $# -lt 2 ]]; then
                    err "参数 $1 需要指定部署模式"
                    exit 1
                fi
                deploy_extra_args+=("--mode" "$2")
                shift 2
                ;;
            --port)
                if [[ $# -lt 2 ]]; then
                    err "参数 $1 需要提供端口号"
                    exit 1
                fi
                deploy_extra_args+=("--port" "$2")
                shift 2
                ;;
            --bind)
                if [[ $# -lt 2 ]]; then
                    err "参数 $1 需要提供监听地址"
                    exit 1
                fi
                deploy_extra_args+=("--bind" "$2")
                shift 2
                ;;
            --no-https|--http-only)
                deploy_extra_args+=("--no-https")
                shift
                ;;
            --https)
                deploy_extra_args+=("--https")
                shift
                ;;
            -y|--yes)
                deploy_extra_args+=("--yes")
                shift
                ;;
            --no-menu)
                no_menu="yes"
                shift
                ;;
            -h|--help)
                cat <<EOF
Heart 一键安装脚本 (https://github.com/VAR7IANT/Heart)

用法:
  bash <(curl -fsSL https://raw.githubusercontent.com/VAR7IANT/Heart/main/install.sh) [选项]

选项:
  -d, --domain <域名>   安装完成后直接一键部署指定域名
  -b, --branch <分支>   配合 --domain 使用，指定要部署的 Git 分支
  --mode <模式>         配合 --domain 使用 (nginx/caddy/apache/standalone/static)
  --port <端口>         配合 --domain 使用，独立端口模式监听端口
  --bind <地址>         配合 --domain 使用，独立端口监听地址
  --no-https            配合 --domain 使用，仅配置 HTTP
  -y, --yes             配合 --domain 使用，非交互确认
  --no-menu             安装完成后不自动打开交互面板
  -h, --help            显示此帮助信息
EOF
                exit 0
                ;;
            *)
                err "未知参数: $1"
                exit 1
                ;;
        esac
    done

    require_root "${orig_args[@]}"

    echo
    printf '%b==================================================%b\n' "$C_MAGENTA" "$C_RESET"
    printf '          %b♥  Heart 一键安装程序  ♥%b\n' "$C_BOLD$C_RED" "$C_RESET"
    printf '%b==================================================%b\n' "$C_MAGENTA" "$C_RESET"

    install_base_deps

    # 1. 拉取或更新仓库
    if [[ -d "${HEART_REPO_DIR}/.git" ]]; then
        info "检测到已有源码目录 ${HEART_REPO_DIR}，正在同步最新版本..."
        git -C "$HEART_REPO_DIR" fetch --depth=1 origin "$HEART_BRANCH"
        git -C "$HEART_REPO_DIR" reset --hard FETCH_HEAD >/dev/null
    else
        info "正在克隆 Heart 仓库 (${HEART_REPO_URL})..."
        mkdir -p "$(dirname "$HEART_REPO_DIR")"
        if [[ -d "$HEART_REPO_DIR" ]]; then
            rm -rf -- "$HEART_REPO_DIR"
        fi
        git clone --depth=1 --branch "$HEART_BRANCH" "$HEART_REPO_URL" "$HEART_REPO_DIR"
    fi

    # 2. 同步默认站点静态页面文件
    mkdir -p "$HEART_WEB_DIR"
    chmod 755 "$HEART_WEB_DIR"
    local f
    for f in "${HEART_SITE_FILES[@]}"; do
        if [[ ! -f "${HEART_REPO_DIR}/${f}" ]]; then
            err "仓库中缺少站点文件: ${f}"
            exit 1
        fi
        install -m 644 "${HEART_REPO_DIR}/${f}" "${HEART_WEB_DIR}/${f}"
    done
    ok "站点静态文件已就绪: ${HEART_WEB_DIR}"

    # 3. 安装全局 heart 命令
    if [[ ! -f "${HEART_REPO_DIR}/heart.sh" ]]; then
        err "仓库中缺少 heart.sh"
        exit 1
    fi
    mkdir -p "$(dirname "$HEART_BIN_PATH")"
    install -m 755 "${HEART_REPO_DIR}/heart.sh" "$HEART_BIN_PATH"
    ok "全局命令已安装: ${HEART_BIN_PATH}"

    # 4. 初始化配置
    init_config_if_missing

    echo
    ok "Heart 安装完成！以后随时在终端输入 ${C_BOLD}${C_CYAN}heart${C_RESET} 即可打开管理面板。"
    echo "  常用命令："
    echo "    heart                              打开交互式管理面板"
    echo "    heart deploy <域名> -b <分支>      部署域名并自选分支（支持多域名共存）"
    echo "    heart switch <域名> <分支>         切换已部署域名的分支"
    echo "    heart update                       拉取各域名对应分支的最新更新"
    echo "    heart remove <域名>                移除单个域名站点"
    echo "    heart uninstall                    完全卸载 Heart"
    echo

    # 5. 根据参数执行直接部署或打开管理面板
    if [[ -n "$domain" ]]; then
        if [[ ${#deploy_extra_args[@]} -gt 0 ]]; then
            exec "$HEART_BIN_PATH" deploy "$domain" "${deploy_extra_args[@]}"
        else
            exec "$HEART_BIN_PATH" deploy "$domain"
        fi
    elif [[ "$no_menu" != "yes" ]] && has_tty; then
        exec "$HEART_BIN_PATH"
    fi
}

main "$@"
