#!/bin/sh
# Prepara o volume persistente e derruba os privilégios para o usuário "node".
set -e

DATA_DIR="${DATA_DIR:-/data}"
APP_USER=node

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR/home" "$DATA_DIR/workspace" "$DATA_DIR/brain" "$DATA_DIR/app"

  # Volumes do Railway nascem com dono root. Ajusta só quando precisa (chown -R pode ser lento).
  if [ "$(stat -c %U "$DATA_DIR/home")" != "$APP_USER" ] || [ "$(stat -c %U "$DATA_DIR/workspace")" != "$APP_USER" ]; then
    echo "[entrypoint] ajustando permissões de $DATA_DIR"
    chown -R "$APP_USER:$APP_USER" "$DATA_DIR"
  fi
  chown "$APP_USER:$APP_USER" "$DATA_DIR" "$DATA_DIR/home" "$DATA_DIR/workspace" "$DATA_DIR/brain" "$DATA_DIR/app"

  as_user() { gosu "$APP_USER" env HOME="$DATA_DIR/home" "$@"; }

  # Identidade do git para commits feitos pelo agente.
  if ! as_user git config --global user.name >/dev/null 2>&1; then
    as_user git config --global user.name "${GIT_USER_NAME:-OS-Devs Agent}"
    as_user git config --global user.email "${GIT_USER_EMAIL:-agente@os-devs.local}"
  fi
  as_user git config --global init.defaultBranch main

  # Shell do terminal web: .bashrc padrão do Debian + prompt "os-devs:pasta$" (só na primeira vez).
  if [ ! -f "$DATA_DIR/home/.bashrc" ]; then
    cp /etc/skel/.bashrc "$DATA_DIR/home/.bashrc"
    cat >> "$DATA_DIR/home/.bashrc" <<'EOF'

# OS-Devs
PS1='\[\e[1;33m\]os-devs\[\e[0m\]:\[\e[1;36m\]\w\[\e[0m\]\$ '
alias ll='ls -alF'
EOF
    chown "$APP_USER:$APP_USER" "$DATA_DIR/home/.bashrc"
  fi

  # Troca de nome do sistema: atualiza só o que este script gravou antes, e só se ninguém mexeu.
  as_user sed -i -e 's/^# Habblaud$/# OS-Devs/' -e '/^PS1=/s/\\\]habblaud\\\[/\\]os-devs\\[/' "$DATA_DIR/home/.bashrc" || true
  if [ "$(as_user git config --global user.name)" = "Habblaud Agent" ]; then
    as_user git config --global user.name "OS-Devs Agent"
  fi
  if [ "$(as_user git config --global user.email)" = "agent@habblaud.com" ]; then
    as_user git config --global user.email "agente@os-devs.local"
  fi

  # Com GH_TOKEN definido, gh e git (HTTPS) ficam autenticados no GitHub.
  if [ -n "$GH_TOKEN" ]; then
    as_user gh auth setup-git >/dev/null 2>&1 || echo "[entrypoint] aviso: gh auth setup-git falhou"
  fi

  exec gosu "$APP_USER" env HOME="$DATA_DIR/home" "$@"
fi

exec "$@"
