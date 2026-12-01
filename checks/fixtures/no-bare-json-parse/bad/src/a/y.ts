export async function y() {
  return await Bun.file('x').json();
}
