import unittest

from main import command_name, command_reply


class BotCommandTests(unittest.TestCase):
    def test_command_name(self):
        self.assertEqual(command_name('/start'), 'start')
        self.assertEqual(command_name('/help@ExampleBot'), 'help')
        self.assertEqual(command_name('  /contact details'), 'contact')
        self.assertIsNone(command_name('hello'))

    def test_known_commands(self):
        self.assertIn('/help', command_reply('start'))
        self.assertIn('/contact', command_reply('help'))
        self.assertIn('не настроены', command_reply('contact').lower())

    def test_unknown_command(self):
        self.assertIn('Неизвестная команда', command_reply('unknown'))


if __name__ == '__main__':
    unittest.main()
