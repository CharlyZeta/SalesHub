# /sdd-dashboard Command (Claude Code)

Generates and updates the standalone Living Visual Dashboard with real-time First-Pass Quality metrics, multi-layer verification matrix, timeline, and interactive contract explorer.

## Generated Visualizations
1. **Hero KPIs**: First-Pass Quality Rate (FPQR), Layer pass rate, Solve rate, and Total active contracts.
2. **AC/DC Layer Matrix**: Visual distribution of tests across Functional, Static Analysis, Security, and Architecture.
3. **Temporal Lifeline**: Historical evolution of the contracts.
4. **Contract Explorer**: Live cards with progress bars and Completion Map states.

## Execution
Call the `sdd_generate_dashboard` tool of the `sdd-gl` MCP server and report the path it writes.
