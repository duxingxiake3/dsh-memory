/**
 * dsh-memory — durable user/workspace memory for DeepSeek Harness.
 *
 * Host half: records session behavior, summarizes it in the background through
 * the Harness LLM service, and injects per-workspace memory into model context.
 * Client half (`./client`) renders the sidebar "Memory" page.
 */
import { MemoryManager } from './lib/manager.js'

export const name = 'dsh-memory'

export const inject = ['sessions', 'systemPrompt', 'tools']

/**
 * @param {any} ctx
 * @param {Record<string, any>} config
 */
export function apply(ctx, config) {
  const manager = new MemoryManager(ctx, config ?? {})
  ctx.effect(() => {
    try {
      manager.start()
    } catch (error) {
      manager.log('error', `memory plugin failed to start: ${error instanceof Error ? error.message : String(error)}`)
    }
    return () => manager.dispose()
  }, 'dsh-memory: runtime')
}
