async function selectInquiryCountry(form, code) {
  const country = form.locator('[name="phone_country"]:enabled');
  await country.waitFor({ state: 'attached' });
  if (await country.isVisible()) {
    await country.selectOption(code);
    return;
  }
  const picker = form.getByRole('combobox');
  await picker.fill(code);
  await form.getByRole('option').and(form.locator(`[data-country-code="${code}"]`)).click();
}

async function fillRequiredInquiryContact(page) {
  const form = page.locator('.inquiry-dialog[open]');
  const country = form.locator('[name="phone_country"]');
  const name = form.locator('[name="display_name"]');
  const phone = form.locator('[name="phone"]');
  if (!(await country.inputValue())) await selectInquiryCountry(form, 'CN');
  if (!(await name.inputValue()).trim()) await name.fill('Synthetic inquiry contact');
  if (!(await phone.inputValue()).trim()) await phone.fill('15900000000');
}

module.exports = { fillRequiredInquiryContact, selectInquiryCountry };
