# E-Commerce Observability Platform

An AI-powered E-Commerce Observability Platform designed to monitor e-commerce operations, provide intelligent customer support, evaluate AI systems, and automate business workflows through AI agents and multi-agent architectures.

This project is developed incrementally across multiple phases and versions, with each version introducing new capabilities while preserving previous functionality.

## Project Overview

The platform combines:

- E-Commerce microservices architecture.
- AI-powered customer support.
- Retrieval-Augmented Generation (RAG).
- AI agents and function calling.
- Multi-agent orchestration.
- AI security and governance.
- AI evaluation and regression testing.
- LLM benchmarking and optimization.
- Observability, monitoring, and production deployment.

**Primary AI Orchestrator:** Node.js

The Node.js AI orchestrator remains the central component responsible for coordinating AI interactions, tools, agents, and workflows.

## Technology Stack

| Component           | Technologies                               |
| ------------------- | ------------------------------------------ |
| Frontend            | React, JavaScript                          |
| Backend             | Node.js, Express                           |
| AI Integration      | OpenRouter, Gemini                         |
| AI Architecture     | RAG, Function Calling, Multi-Agent Systems |
| Database            | PostgreSQL                                 |
| Vector Search       | pgvector                                   |
| Authentication      | Better Auth                                |
| Observability       | Langfuse                                   |
| Containers          | Docker, Docker Compose                     |
| AI Testing          | Golden Datasets, Regression Testing        |
| Performance Testing | k6                                         |
| CI/CD               | GitHub Actions                             |
| Version Control     | Git, GitHub                                |

_The technology list may evolve as the project progresses._

## Project Development Roadmap

### Phase 1 – Basic E-Commerce Observability

Foundation of the e-commerce platform and its initial observability capabilities.

### Phase 2 – AI-Powered Customer Support

Introduction of AI chatbot functionality and intelligent customer support.

### Phase 3 – Intelligent AI Agent

Development of an AI agent with conversation memory, RAG, hybrid retrieval, function calling, grounded responses, and safety controls.

Key capabilities:

- Conversation memory.
- Document-based RAG.
- Hybrid retrieval using PostgreSQL and pgvector.
- Order, product, inventory, and payment tools.
- AI security and grounded responses.
- Langfuse integration.

### Phase 4 – Advanced Agentic System

Extension of the single-agent architecture into a multi-agent system.

Key capabilities:

- Supervisor agent.
- Customer support agent.
- Order management agent.
- Product recommendation agent.
- Knowledge agent.
- Agent registry and communication.
- Task planning, delegation, and execution.

### Phase 5 – AI Security and Governance

Security, privacy, access control, and governance for AI systems.

### Phase 6 – AI Evaluation and Optimization

Evaluation, testing, benchmarking, and optimization of AI functionality.

Key capabilities:

- AI response quality evaluation.
- RAG evaluation.
- Multi-agent evaluation.
- AI regression testing.
- LLM model benchmarking.
- AI performance optimization.
- AI evaluation dashboard.

### Phase 7 – Production Deployment and Scaling

Production readiness, deployment, scalability, reliability, and monitoring.

## Repository and Version Management

This project uses a single GitHub repository with Git branches and Git Worktrees.

Each phase contains multiple versions. Every version has its own Git branch and independent working directory.

### Branch Naming Convention

Branches follow this convention:

`phase/PHASE.VERSION`

Examples:

- `phase/1.1`
- `phase/1.2`
- `phase/2.1`
- `phase/2.2`
- `phase/3.1`
- `phase/3.2`
- `phase/3.3`
- `phase/6.3`
- `phase/6.4`

### Directory Structure

```text
EcommerceObservability/
│
├── Git-Repository/
│   ├── .git/
│   ├── .gitignore
│   └── README.md
│
├── Phase-1/
│   ├── Version-1.1/
│   └── Version-1.2/
│
├── Phase-2/
│   ├── Version-2.1/
│   └── Version-2.2/
│
├── Phase-3/
│   ├── Version-3.1/
│   ├── Version-3.2/
│   └── Version-3.3/
│
├── Phase-4/
├── Phase-5/
├── Phase-6/
└── Phase-7/
```

**Note:** The directory structure above illustrates the intended organization. The phase/version folders are Git Worktrees associated with the primary repository, not ordinary folders tracked inside the primary repository.

### Git Worktree Strategy

- One primary Git repository.
- One GitHub remote repository.
- One branch per version.
- One independent working directory per version.
- Shared Git history across all worktrees.
- Sequential version development.
- Completed features are integrated into `main` through Pull Requests.

## Development Workflow

### 1. Switch to main

```bash
git switch main
git pull origin main
```

### 2. Create a feature branch

```bash
git switch -c phase/6.3
```

### 3. Create a worktree

```bash
git worktree add ../Phase-6/Version-6.3 phase/6.3
```

### 4. Implement the feature

Develop and test the functionality inside the corresponding version folder.

### 5. Commit changes

```bash
git add .
git commit -m "feat: implement Phase 6.3"
```

### 6. Push the branch

```bash
git push -u origin phase/6.3
```

### 7. Create a Pull Request

Create a Pull Request on GitHub and merge the completed version into `main` after testing and review.

### 8. Verify worktrees

```bash
git worktree list
```

## Environment Configuration

Create environment files locally for each service.

For example:

```bash
cp .env.example .env
```

Configure the required environment variables, including:

- Database credentials.
- OpenRouter API key.
- Gemini API key.
- Authentication secrets.
- Langfuse credentials.
- Service configuration.

**Never commit actual credentials, API keys, passwords, private certificates, or production environment files.**

The repository uses `.gitignore` to exclude sensitive and generated files.

## Running the Project

For Docker Compose development environments:

```bash
docker compose \
  -f docker-compose.yml \
  -f docker-compose.dev.yml up --build
```

To run services in the background:

```bash
docker compose \
  -f docker-compose.yml \
  -f docker-compose.dev.yml up -d
```

Individual services can be built and started as needed.

## Testing and Quality Assurance

Testing is performed progressively throughout development.

Testing approaches include:

- Unit testing.
- Integration testing.
- API testing.
- AI response evaluation.
- RAG retrieval testing.
- Function-calling testing.
- Multi-agent workflow testing.
- Security regression testing.
- Performance and load testing.

GitHub Actions is used for automating appropriate tests and validating Pull Requests.

## Security Guidelines

- Keep secrets outside Git.
- Use `.env.example` for configuration templates.
- Never commit real API keys or database passwords.
- Apply authentication and authorization across protected services.
- Validate AI tool calls and user permissions.
- Protect customer and business data.
- Rotate any credentials accidentally exposed in Git history.

## Project Goals

The long-term goal is to develop a production-ready, intelligent e-commerce platform that combines:

1. Reliable e-commerce microservices.
2. Intelligent AI customer support.
3. Context-aware AI agents.
4. Collaborative multi-agent workflows.
5. Secure and governed AI operations.
6. Automated AI evaluation and optimization.
7. Scalable production infrastructure.

## Version Control

**Repository:** `ecommerce-observability`

**Default Branch:** `main`

**Development Branches:** `phase/*`

**Version Control:** Git and GitHub

**Working Directory Management:** Git Worktrees

---

_This project is under continuous development. Each phase and version represents an incremental improvement toward a complete AI-powered E-Commerce Observability Platform._
