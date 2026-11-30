SHELL := bash

.PHONY: test lint

test:
	bats tests
	tests/contract/run-contract.sh

lint:
	shellcheck -x bin/igor contrib/igor-rollback lib/*.sh $(wildcard lib/adapters/*/*.sh) $(wildcard tests/fakes/*) tests/contract/run-contract.sh
