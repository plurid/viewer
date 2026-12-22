/** A command's label as the page shows it, whether its definition holds the words or asks for them
 * at the moment it is shown. */
export function labelOf<Context>(
  command: { label: string | ((context: Context) => string) } | undefined,
  context?: Context,
): string | undefined {
  return typeof command?.label === 'function' ? command.label(context as Context) : command?.label;
}
