# Films each Cucumber scenario from the virtual display:
#   FILM_DIR=<dir> bunny-stack cucumber -r ~/.claude/skills/factory-capture/scripts/film.rb <feature:line>
# Writes <dir>/<scenario>-passed.mp4 or -FAILED.mp4. Needs a browser on the display: not HEADLESS.
FILM_DIR = File.expand_path(ENV.fetch('FILM_DIR', 'videos'))
RECORD_SCREEN = File.join(__dir__, 'record-screen')

Before do |scenario|
  slug = scenario.name.downcase.gsub(/[^a-z0-9]+/, '-')[0, 80].gsub(/\A-+|-+\z/, '')
  @film_base = File.join(FILM_DIR, slug)
  system(RECORD_SCREEN, 'start', "#{@film_base}.recording.mp4", exception: true)
end

After do |scenario|
  next unless @film_base

  system(RECORD_SCREEN, 'stop', out: File::NULL, exception: true)
  File.rename("#{@film_base}.recording.mp4", "#{@film_base}-#{scenario.failed? ? 'FAILED' : 'passed'}.mp4")
end
