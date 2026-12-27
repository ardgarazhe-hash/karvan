export const customerKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('sq');

/** Finds the customer a typed name belongs to. Capital letters and extra spaces don't matter. */
export function matchCustomer(name: string, customers: { id: string; name: string }[]): { id?: string; error?: string } {
  const same = customers.filter(c => customerKey(c.name) === customerKey(name));
  return same.length > 1 ? { error: 'Several customers have this name. Give each one a different name under Customers first.' } : { id: same[0]?.id };
}
