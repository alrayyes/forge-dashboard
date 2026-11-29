# Spec Delta

## Purpose

What may enter the core as a fact about a forge, in what form, and which
direction the code's dependencies point.

## ADDED Requirements

### Requirement: Facts enter through one port as plain data

Every fact SHALL enter the core through one port, as plain data that survives
serialising and reading back unchanged. A fact SHALL NOT carry a connection, a
callback or another live object.

#### Scenario: Round trip

- **WHEN** a fact is serialised and read back
- **THEN** applying either one gives the same result

### Requirement: Facts are forge-neutral and partial

A fact SHALL NOT carry a forge's payload shape or event name. A field a fact
does not mention SHALL NOT be set from the fact. Identifiers needed to act on a forge
SHALL stay opaque to the core.

#### Scenario: Field not mentioned

- **WHEN** a fact about a row leaves a field out
- **THEN** the stored value of that field is not set from the fact

### Requirement: Dependencies point inwards

The core, `internal/dashboard` and any package holding apply, SHALL NOT directly
import a forge adapter or an HTTP package. The continuous integration pipeline
SHALL fail when it does.

#### Scenario: Forbidden import

- **WHEN** a change makes the core directly import a forge adapter or an HTTP
  package
- **THEN** the pipeline fails
