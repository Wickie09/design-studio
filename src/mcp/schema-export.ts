// Build helper: turns the zod tool definitions into plain JSON Schema for the web relay.
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { INSTRUCTIONS, TOOLS } from './tools';

export function toolsJson() {
  return {
    instructions: INSTRUCTIONS,
    tools: TOOLS.map((t) => {
      const schema: any = zodToJsonSchema(z.object(t.schema), { strictUnions: true, $refStrategy: 'none' });
      delete schema.$schema;
      return { name: t.name, description: t.description, inputSchema: schema };
    }),
  };
}
