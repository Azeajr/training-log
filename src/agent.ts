import { createAgent, registerTools } from '@ui-sdk/solid/agent'

type Step = { confirm?: string }

/**
 * What a browser's own agent may do here: anything a tap can, except what is
 * marked `data-agent-confirm`. Those are asked in a browser dialog, which the
 * agent cannot answer and which leaves the app's own confirmation in place.
 */
export const allowStep = ({ confirm }: Step) => !confirm || window.confirm(confirm)

export const connectAgent = () => registerTools(createAgent({ allow: allowStep }), { allow: () => true })
