# language: en
# Generated from the event model by ohc event-model --gherkin. Do not edit: change the model.
Feature: Find

  Rule: Where am I
    # LOST-1: A note can be found the moment it is saved · Searches with a result: 60 % → 75 %
    # FORGET-2: Open tasks first, and ticked off in one step · Users who come back to their open tasks in a week: 30 % → 40 %
    How many notes and open tasks there are, and the latest notes.

    @golden @adopted
    Scenario: overview.counts
      Given Two notes, one open task and one done
      When The AI asks for the overview
      Then It says 2 notes and 1 open task

  Rule: Find a note
    # LOST-2: A word in the title counts more than one in the text · Right note in the top 3: 58 % → 70 %
    Lexical search: a word in the title counts more than one in the text.

    @golden @adopted
    Scenario: search.title-first
      Given One note with the word in its title and one with it only in the text
      When They search for the word
      Then The note with it in the title comes first

    @not-golden @layer-6
    Scenario: search.recall
      Given The questions in the retrieval set
      When Each is searched
      Then Every expected note comes back
