SHELL := bash

.PHONY: test lint

test:
	bats tests $(wildcard tests/contract)

lint:
	shellcheck -x bin/igor lib/*.sh $(wildcard lib/adapters/*/*.sh) $(wildcard tests/fakes/*)
