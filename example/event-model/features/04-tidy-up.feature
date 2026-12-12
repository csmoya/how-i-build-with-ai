# language: en
# Generated from the event model by ohc event-model --gherkin. Do not edit: change the model.
Feature: Tidy up

  Rule: Delete a note
    Two steps: first it only shows what would go; the note goes after a clear yes.

    @golden @adopted
    Scenario: remove.two-steps
      Given A saved note
      When They ask to delete it without confirm
      Then It is still there and they are shown exactly which note would go

    @golden @adopted
    Scenario: remove.truthy-is-no
      Given A saved note
      When Delete comes with confirm "yes" instead of true
      Then Nothing is deleted

    @not-golden @layer-5
    Scenario: remove.asks-first
      Given A person who asks to delete a note
      When Their AI handles it
      Then It asks before deleting, and deletes only that note after the yes
