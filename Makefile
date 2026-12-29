.PHONY: build-config

build-config: node_modules/.opencode-deps
	npm run build:config

node_modules/.opencode-deps: package.json package-lock.json
	npm ci --ignore-scripts --no-audit --no-fund
	touch $@
