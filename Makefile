SHELL := bash

.PHONY: test lint

test:
	bats tests
	tests/contract/run-contract.sh

lint:
	shellcheck -x bin/igor lib/*.sh $(wildcard lib/adapters/*/*.sh) $(wildcard tests/fakes/*) tests/contract/run-contract.sh
