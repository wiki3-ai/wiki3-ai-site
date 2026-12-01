FROM python:3.13

ARG JUPYTER_PORT=8000
ENV JUPYTER_PORT=${JUPYTER_PORT}

ARG APP_DIR=/app
ENV APP_DIR=${APP_DIR}

# ai-sdk-chat-kernel requires Node ^22.12 || ^24 || >=26 to build its labextension
ARG NODE_VERSION=22.23.5

RUN apt-get update && apt-get install -y \
    curl \
    git \
    xz-utils \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN set -eux; \
    case "$(dpkg --print-architecture)" in \
      amd64) node_arch=x64 ;; \
      arm64) node_arch=arm64 ;; \
      *) echo "unsupported architecture" >&2; exit 1 ;; \
    esac; \
    curl -fsSLo /tmp/node.tar.xz "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${node_arch}.tar.xz"; \
    tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 --no-same-owner; \
    rm /tmp/node.tar.xz; \
    node --version; \
    npm --version

WORKDIR ${APP_DIR}
COPY . ${APP_DIR}

RUN git submodule update --init --recursive --force  \
    && pip install --upgrade pip \
    && pip install uv \
    && uv pip install --system . \
    && uv pip install --system ai-sdk-chat-kernel/ \
    && uv pip install --system built-in-ai-chat-kernel/ \
    && uv pip install --system webllm-chat-kernel/ \
    && uv pip install --system cell-run-button/ \
    && uv pip install --system jupyterlab-publish/

RUN rm -rf docs .jupyterlite.doit.db \
    && jupyter lite build

EXPOSE ${JUPYTER_PORT}
CMD ["jupyter", "lite", "serve", "--port", "${JUPYTER_PORT}"]
