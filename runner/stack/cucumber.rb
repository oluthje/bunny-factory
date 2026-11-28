# Loaded after integration-tests' own support files by `bunny-stack cucumber`.

# The setup recipes carry the SAML certificate of the team's test identity provider, whose private
# key the runner doesn't hold. The recipe is sent to the api with the snapshot's throwaway
# certificate instead, so the key the suite signs with (SAML_PRIVATE_KEY) matches. The file on
# disk is unchanged.
module FactorySamlRecipe
  def read(path, *args, **kwargs)
    text = super
    return text unless path.to_s.match?(%r{features/setup/recipes/[^/]+\.json\z})

    text.sub(/"saml_signature_certificate":\s*"(?:[^"\\]|\\.)*"/) { %("saml_signature_certificate": #{ENV.fetch('SAML_CERTIFICATE').to_json}) }
  end
end
File.singleton_class.prepend(FactorySamlRecipe)

# Registers the Chrome drivers with the snapshot's Chromium and chromedriver: Selenium Manager,
# which would find them, can't reach its lookup host from the sandbox. BeforeAll, so it wins
# whatever the load order.
BeforeAll do
  %i[selenium_chrome selenium_chrome_headless].each do |id|
    Capybara.register_driver id do |app|
      options = Selenium::WebDriver::Chrome::Options.new
      options.binary = ENV.fetch('CHROME_BIN')
      args = %w[--no-sandbox --disable-dev-shm-usage --ignore-certificate-errors --no-first-run
                --disable-infobars --hide-crash-restore-bubble --window-position=0,0 --window-size=1920,1080]
      args << '--headless=new' if id == :selenium_chrome_headless
      args.each { |a| options.add_argument(a) }
      options.add_preference('download.default_directory', BROWSER_DOWNLOAD_DIR) if defined?(BROWSER_DOWNLOAD_DIR)
      options.add_preference('download.prompt_for_download', false)
      options.accept_insecure_certs = true
      service = Selenium::WebDriver::Service.chrome(path: ENV.fetch('CHROMEDRIVER'))
      Capybara::Selenium::Driver.new(app, browser: :chrome, options:, service:)
    end
  end
end
